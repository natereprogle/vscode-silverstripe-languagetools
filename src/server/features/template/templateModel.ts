/**
 * templateModel.ts
 *
 * Answers "what is `$Foo` here?", which completion, hover and go-to-definition
 * all share.  Two questions make that up:
 *
 *  1. Which class renders this template?  See {@link TemplateModel.rootScope}.
 *  2. Which `<% loop %>` / `<% with %>` blocks surround the cursor, and what
 *     does each change the scope to?  See {@link TemplateModel.scopesAt}.
 *
 * Everything degrades to "unknown" rather than guessing, because SilverStripe
 * allows plenty that cannot be worked out without running it.
 */

import { matchBlocks, scanTags } from '../../util/ssTags';
import { findMember, type PhpIndex } from '../indexer/phpIndex';
import { parseType, type PhpMember } from '../indexer/phpParser';
import { describeTemplate, type TemplateIndex } from '../indexer/templateIndex';
import {
  parseUsedBy,
  parseVarAnnotations,
  resolveUsedByPaths,
  type VarAnnotation,
} from './annotations';
import { GLOBAL_VARIABLES, LIST_ITEM_METHODS, PAGE_VARIABLES } from './builtins';
import { parseLookup, type Segment } from './lookup';

/** Classes a value may be.  Empty means the type is not known. */
export interface Type {
  classes: string[];
  list: boolean;
}

/** A variable that comes from outside the class. */
export interface Argument {
  type: Type;
  annotation?: VarAnnotation;
}

export interface Scope {
  type: Type;
  /** Passed with `<% include Card Title=$Heading %>`, or declared by `@var`. */
  args: Map<string, Argument>;
  isLoop: boolean;
}

export interface Resolved {
  type: Type;
  member?: PhpMember;
  annotation?: VarAnnotation;
  /** Set while only `$Up` / `$Top` were read, so names still come from it. */
  scope?: Scope;
}

const UNKNOWN: Type = { classes: [], list: false };
const MAX_INCLUDE_DEPTH = 4;
const MAX_INCLUDE_SITES = 10;

export class TemplateModel {
  constructor(
    private readonly php: PhpIndex,
    private readonly templates: TemplateIndex,
    private readonly folders: readonly string[]
  ) {}

  /** Scope at the top of a template: what is inferred plus its `@var` lines. */
  rootScope(filePath: string, source: string, depth = 0): Scope {
    const root = this.inferScope(filePath, source, depth);
    for (const annotation of parseVarAnnotations(source, filePath)) {
      const { name } = annotation;
      const known = annotation.type ? undefined : this.resolveInScope(root, name)?.type;
      root.args.set(name, { type: known ?? this.typeNamed(annotation.type), annotation });
    }
    return root;
  }

  /**
   * Taken from the first of these that applies:
   *
   *  1. a `<%-- @used-by path/to/File.php --%>` annotation;
   *  2. PHP that renders it by name (`renderWith('App/Card')`, `$template`);
   *  3. its path, e.g. `templates/App/Layout/HomePage.ss` → `App\HomePage`;
   *  4. for an include, the scope of every place that includes it.
   */
  private inferScope(filePath: string, source: string, depth: number): Scope {
    const usedBy = resolveUsedByPaths(parseUsedBy(source), filePath, this.folders);
    if (usedBy.length > 0) {
      return scope(
        usedBy.flatMap((p) => {
          this.php.ensureFile(p);
          return this.php.classesInFile(p).map((c) => c.fqcn);
        })
      );
    }

    const template = describeTemplate(filePath);
    if (!template) {
      return scope([]);
    }
    const renderers = this.php.findRenderersOf(template.name).map((c) => c.fqcn);
    const named = template.type === 'Includes' ? [] : this.classesNamed(template.name);
    const classes = [...new Set([...renderers, ...named].flatMap((c) => this.withController(c)))];
    if (classes.length > 0 || depth >= MAX_INCLUDE_DEPTH) {
      return scope(classes);
    }

    const merged = scope([]);
    for (const site of this.templates.includeSites(template.name).slice(0, MAX_INCLUDE_SITES)) {
      const { filePath: caller, text } = site.template;
      if (caller === filePath) {
        continue;
      }
      const scopes = this.scopesAt(caller, text, site.offset, depth + 1);
      const current = scopes[scopes.length - 1];
      merged.type.classes.push(...current.type.classes);
      current.args.forEach((arg, name) => merged.args.set(name, arg));

      const tag = scanTags(text).find((t) => t.start === site.offset)!;
      for (const arg of tag.args.matchAll(/(\w+)\s*=\s*(\$)?/g)) {
        const value = arg[2]
          ? parseLookup(text, tag.argsStart + arg.index + arg[0].length).segments
          : null;
        merged.args.set(arg[1], { type: (value && this.resolve(scopes, value)?.type) ?? UNKNOWN });
      }
    }
    merged.type.classes = [...new Set(merged.type.classes)];
    return merged;
  }

  /** Scopes enclosing `offset`, outermost first.  Never empty. */
  scopesAt(filePath: string, source: string, offset: number, depth = 0): Scope[] {
    const scopes = [this.rootScope(filePath, source, depth)];
    const tags = scanTags(source);
    const { pairs, unclosed } = matchBlocks(source, tags);
    const closedAt = new Map(pairs.map((p) => [p.open, p.close.start]));

    for (const tag of [...closedAt.keys(), ...unclosed].sort((a, b) => a.start - b.start)) {
      const isLoop = tag.keyword === 'loop' || tag.keyword === 'control';
      const encloses = tag.end <= offset && offset <= (closedAt.get(tag) ?? Infinity);
      if (!encloses || (!isLoop && tag.keyword !== 'with')) {
        continue;
      }
      const at = /^\s*\$?(?=[A-Za-z_])/.exec(tag.args);
      const target = at
        ? this.resolve(scopes, parseLookup(source, tag.argsStart + at[0].length).segments)?.type
        : scopes[scopes.length - 1].type; // `<% loop %>` repeats the current scope.
      scopes.push({
        type: { classes: target?.classes ?? [], list: !isLoop && (target?.list ?? false) },
        args: new Map(),
        isLoop,
      });
    }
    return scopes;
  }

  /** Follow a lookup through the scopes.  Null when any step is unknown. */
  resolve(scopes: readonly Scope[], segments: readonly Segment[]): Resolved | null {
    let stack = scopes;
    const top = (): Resolved => {
      const last = stack[stack.length - 1];
      return { type: last.type, scope: last };
    };
    let current = top();
    /** True until a real member is read, i.e. while names can come from scope. */
    let atScope = true;

    for (const { name } of segments) {
      if (atScope && (name === 'Up' || name === 'Top')) {
        stack = stack.slice(0, name === 'Top' ? 1 : Math.max(1, stack.length - 1));
        current = top();
        continue;
      }
      if (name === 'Me') {
        continue;
      }
      const next = atScope
        ? this.resolveInScope(stack[stack.length - 1], name)
        : this.resolveOn(current.type, name);
      if (!next) {
        return null;
      }
      current = next;
      atScope = false;
    }
    return current;
  }

  /** Members offered on a type.  Lists offer the list class's own members. */
  membersOf(type: Type): PhpMember[] {
    const classes = type.list ? ['SilverStripe\\ORM\\DataList'] : type.classes;
    return classes.flatMap((c) => this.php.members(c));
  }

  private resolveInScope(current: Scope, name: string): Resolved | null {
    const arg = current.args.get(name);
    if (arg) {
      return { type: arg.type, annotation: arg.annotation };
    }
    const found = this.resolveOn(current.type, name);
    if (found) {
      return found;
    }
    const global = GLOBAL_VARIABLES.find((v) => v.name === name);
    return global ? { type: global.type ? { classes: [global.type], list: false } : UNKNOWN } : null;
  }

  private resolveOn(type: Type, name: string): Resolved | null {
    if (type.list && LIST_ITEM_METHODS.has(name)) {
      return { type: { classes: type.classes, list: false } };
    }
    const members = this.membersOf(type);
    const member = findMember(members, name);
    if (!member) {
      return null;
    }
    // Methods like Sort() and Limit() return another list of the same items.
    if (type.list && (member.type?.list || member.type?.name === 'static')) {
      return { member, type };
    }
    const cast = member.type ?? members.find((m) => m.kind === 'casting' && m.name === name)?.type;
    const list = cast?.list ?? false;
    if (cast?.name && cast.name !== 'static') {
      return { member, type: { classes: this.withController(cast.name, false), list } };
    }
    if (cast?.name === 'static') {
      return { member, type: { classes: type.classes, list } };
    }
    // `Children()` and `Menu()` are untyped in PHP but always hold pages.
    const page = PAGE_VARIABLES.has(name) ? this.classesNamed('Page') : [];
    return { member, type: { classes: page, list: list || page.length > 0 } };
  }

  /** The type written in an annotation.  The namespace may be left out. */
  private typeNamed(raw: string): Type {
    const ref = parseType(raw);
    if (!ref?.name) {
      return { classes: [], list: ref?.list ?? false };
    }
    const exact = this.php.get(ref.name);
    const found = exact ? [exact] : ref.name.includes('\\') ? [] : this.php.findByShortName(ref.name);
    return { classes: found.map((c) => c.fqcn), list: ref.list };
  }

  /** Classes a template name stands for.  `Page_results` belongs to `Page`. */
  private classesNamed(name: string): string[] {
    for (const candidate of [name, name.replace(/_[^_/]*$/, '')]) {
      const exact = this.php.get(candidate.replace(/\//g, '\\'));
      if (exact) {
        return [exact.fqcn];
      }
      // Themes often leave out the namespace.
      const short = this.php.findByShortName(candidate.slice(candidate.lastIndexOf('/') + 1));
      if (short.length > 0) {
        return short.map((c) => c.fqcn);
      }
    }
    return [];
  }

  /** Pages render through their controller, which falls back to the page. */
  private withController(fqcn: string, includeController = true): string[] {
    if (includeController) {
      for (const cls of this.php.ancestry(fqcn)) {
        const controller =
          this.php.get(`${cls.fqcn}Controller`) ?? this.php.get(`${cls.fqcn}_Controller`);
        if (controller) {
          return [controller.fqcn, fqcn];
        }
      }
    }
    return [fqcn];
  }
}

function scope(classes: string[]): Scope {
  return { type: { classes, list: false }, args: new Map(), isLoop: false };
}
