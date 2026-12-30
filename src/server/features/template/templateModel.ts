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

import { matchBlocks, scanTags, type SsTag } from '../../util/ssTags';
import { findMember, type PhpIndex } from '../indexer/phpIndex';
import { parseType, type PhpClass, type PhpMember } from '../indexer/phpParser';
import { describeTemplate, type TemplateIndex } from '../indexer/templateIndex';
import { TypeInference, type Inferred, type TemplateDatum } from '../indexer/typeInference';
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
  /** Worked out from code, here or earlier in the chain.  Not sure enough to base a warning on. */
  isInferred?: boolean;
}

/** A variable that comes from outside the class. */
export interface Argument {
  type: Type;
  annotation?: VarAnnotation;
  /** Set when PHP gives it to the template, e.g. through `customise()`. */
  data?: TemplateDatum;
}

export interface Scope {
  type: Type;
  /**
   * Passed with `<% include Card Title=$Heading %>`, declared by `@var`, or
   * given by `customise(['Title' => …])`.
   */
  args: Map<string, Argument>;
  isLoop: boolean;
  /**
   * Some of what renders this could not be worked out, so names missing from
   * `type` may still exist.
   */
  partial: boolean;
}

/** Scopes enclosing an offset, outermost first.  Never empty. */
export type ScopeFinder = (offset: number) => Scope[];

export interface Resolved {
  type: Type;
  member?: PhpMember;
  annotation?: VarAnnotation;
  data?: TemplateDatum;
  /** What PHP code was found to give when it is not an object, e.g. `string`. */
  label?: string;
  /** Set while only `$Up` / `$Top` were read, so names still come from it. */
  scope?: Scope;
}

const UNKNOWN: Type = { classes: [], list: false };
const MAX_INCLUDE_DEPTH = 4;
const MAX_INCLUDE_SITES = 10;

export class TemplateModel {
  private readonly inference: TypeInference;

  constructor(
    private readonly php: PhpIndex,
    private readonly templates: TemplateIndex,
    private readonly folders: readonly string[]
  ) {
    this.inference = new TypeInference(php);
  }

  /** Scope at the top of a template: what is inferred plus its `@var` lines. */
  rootScope(filePath: string, source: string, depth = 0): Scope {
    const root = this.inferScope(filePath, source, depth);
    for (const annotation of parseVarAnnotations(source, filePath)) {
      const { name } = annotation;
      const known = annotation.type ? undefined : this.resolveInScope(root, name)?.type;
      const data = root.args.get(name)?.data;
      root.args.set(name, { type: known ?? this.typeNamed(annotation.type), annotation, data });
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
    const classes = this.renderersOf(filePath, source);
    const template = describeTemplate(filePath);
    if (classes.length > 0 || !template || depth >= MAX_INCLUDE_DEPTH) {
      const found = scope(classes);
      // Rendered for some other object, so these classes may be the wrong ones.
      found.partial =
        parseUsedBy(source).length === 0 &&
        template !== undefined &&
        this.php.findRenderersOf(template.name).some((c) => c.lentTemplates.includes(template.name));
      this.addTemplateData(found, template?.name ?? '');
      return found;
    }

    const merged = scope([]);
    const sites = this.templates.includeSites(template.name);
    merged.partial = sites.length > MAX_INCLUDE_SITES;
    for (const site of sites.slice(0, MAX_INCLUDE_SITES)) {
      const { filePath: caller, text } = site.template;
      if (caller === filePath) {
        continue;
      }
      const scopes = this.scopesAt(caller, text, site.offset, depth + 1);
      const current = scopes[scopes.length - 1];
      merged.partial ||= current.partial || current.type.classes.length === 0;
      merged.type.classes.push(...current.type.classes);
      merged.type.isInferred ||= current.type.isInferred;
      // An include is given the current item but not the arguments around it, so
      // those stop here.  `customise()` data is part of the item, and a `@var` in
      // a page may describe some that was not found.
      current.args.forEach((arg, name) => {
        if (arg.data || (arg.annotation && site.template.type !== 'Includes')) {
          merged.args.set(name, arg);
        }
      });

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

  /** Add what the classes give this template through `customise()`. */
  private addTemplateData(root: Scope, template: string): void {
    for (const data of this.inference.templateData(root.type.classes, template)) {
      if (data.hidesMember || !this.resolveOn(root.type, data.name)) {
        root.args.set(data.name, { type: typeOf(data.type), data });
      }
    }
  }

  /**
   * Classes that render a template themselves: rules 1 to 3 of
   * {@link inferScope}.  Empty for an include that only its callers explain.
   */
  renderersOf(filePath: string, source: string): string[] {
    const usedBy = resolveUsedByPaths(parseUsedBy(source), filePath, this.folders);
    if (usedBy.length > 0) {
      return usedBy.flatMap((p) => {
        this.php.ensureFile(p);
        return this.php.classesInFile(p).map((c) => c.fqcn);
      });
    }
    const template = describeTemplate(filePath);
    if (!template) {
      return [];
    }
    const renderers = this.php.findRenderersOf(template.name).map((c) => c.fqcn);
    const named = template.type === 'Includes' ? [] : this.classesNamed(template.name);
    return [...new Set([...renderers, ...named].flatMap((c) => this.withController(c)))];
  }

  /** Scopes enclosing `offset`, outermost first.  Never empty. */
  scopesAt(filePath: string, source: string, offset: number, depth = 0): Scope[] {
    return this.scopeFinder(filePath, source, depth)(offset);
  }

  /** Like {@link scopesAt}, for looking up many offsets in one template. */
  scopeFinder(filePath: string, source: string, depth = 0): ScopeFinder {
    const root = this.rootScope(filePath, source, depth);
    const { pairs, unclosed } = matchBlocks(source);
    const blocks = [
      ...pairs.map(({ open, close }) => ({ open, end: close.start })),
      ...unclosed.map((open) => ({ open, end: Infinity })),
    ]
      .filter(({ open }) => /^(?:loop|control|with)$/.test(open.keyword))
      .sort((a, b) => a.open.start - b.open.start);
    const known = new Map<SsTag, Scope>();

    return (offset) => {
      const scopes = [root];
      for (const { open, end } of blocks) {
        if (open.end <= offset && offset <= end) {
          if (!known.has(open)) {
            known.set(open, this.blockScope(source, open, scopes));
          }
          scopes.push(known.get(open)!);
        }
      }
      return scopes;
    };
  }

  private blockScope(source: string, tag: SsTag, scopes: readonly Scope[]): Scope {
    const isLoop = tag.keyword !== 'with';
    const current = scopes[scopes.length - 1];
    const at = /^\s*\$?(?=[A-Za-z_])/.exec(tag.args);
    const target = at
      ? this.resolve(scopes, parseLookup(source, tag.argsStart + at[0].length).segments)?.type
      : current.type; // `<% loop %>` repeats the current scope.
    return {
      type: { ...target, classes: target?.classes ?? [], list: !isLoop && (target?.list ?? false) },
      args: new Map(),
      isLoop,
      partial: current.partial,
    };
  }

  /** The indexed class behind a name in a {@link Type}. */
  classNamed(fqcn: string): PhpClass | undefined {
    return this.php.get(fqcn);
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
      return { ...arg, label: arg.annotation?.type ? undefined : arg.data?.type?.label };
    }
    const found = this.resolveOn(current.type, name);
    if (found) {
      return found;
    }
    const global = GLOBAL_VARIABLES.find((v) => v.name === name);
    return global ? { type: global.type ? { classes: [global.type], list: false } : UNKNOWN } : null;
  }

  private resolveOn(type: Type, name: string): Resolved | null {
    const found = this.memberOn(type, name);
    return found && type.isInferred ? { ...found, type: { ...found.type, isInferred: true } } : found;
  }

  private memberOn(type: Type, name: string): Resolved | null {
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
    if (page.length === 0) {
      const self = type.classes.find((c) => this.php.members(c).includes(member)) ?? member.owner;
      const inferred = this.inference.returnType(member, self);
      if (inferred) {
        return { member, type: typeOf(inferred), label: inferred.label };
      }
    }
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

  /** Pages render through their controller, which falls back to the page's members. */
  private withController(fqcn: string, includeController = true): string[] {
    if (includeController) {
      const page = /^(.+?)_?Controller$/.exec(fqcn)?.[1];
      const ownPage = page && this.php.get(page);
      if (ownPage) {
        return [fqcn, ownPage.fqcn];
      }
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

function typeOf(inferred: Inferred | null): Type {
  return inferred ? { classes: inferred.classes, list: inferred.list, isInferred: true } : UNKNOWN;
}

function scope(classes: string[]): Scope {
  return { type: { classes, list: false }, args: new Map(), isLoop: false, partial: false };
}
