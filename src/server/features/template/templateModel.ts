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
  /** Full class names. */
  classes: string[];
  /** Whether it is a list, whose items are of these classes. */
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

/** What names can refer to at one level: the template itself, or a block inside it. */
export interface Scope {
  /** The current item. */
  type: Type;
  /**
   * Passed with `<% include Card Title=$Heading %>`, declared by `@var`, or
   * given by `customise(['Title' => …])`.
   */
  args: Map<string, Argument>;
  /** Whether `$Pos` and the like are available. */
  isLoop: boolean;
  /**
   * Some of what renders this could not be worked out, so names missing from
   * `type` may still exist.
   */
  partial: boolean;
}

/** Scopes enclosing an offset, outermost first.  Never empty. */
export type ScopeFinder = (offset: number) => Scope[];

/** What a variable turned out to be, and where that was learned. */
export interface Resolved {
  /** Type of the value. */
  type: Type;
  /** The PHP member that was read, if it is one. */
  member?: PhpMember;
  /** The `@var` that declares it, if any. */
  annotation?: VarAnnotation;
  /** The PHP that gives it to the template, if any. */
  data?: TemplateDatum;
  /** What PHP code was found to give when it is not an object, e.g. `string`. */
  label?: string;
  /** Set while only `$Up` / `$Top` were read, so names still come from it. */
  scope?: Scope;
}

/** For a value nothing is known about. */
const UNKNOWN: Type = { classes: [], list: false };
/** Limits for working out an include from its callers, which may include each other. */
const MAX_INCLUDE_DEPTH = 4;
const MAX_INCLUDE_SITES = 10;

/** Answers questions about variables, using the indexes of one project. */
export class TemplateModel {
  /** For members whose PHP does not declare a type. */
  private readonly inference: TypeInference;

  /**
   * Keeps the indexes to look things up in.  They are read when a question is asked.
   *
   * @param {PhpIndex} php - The project's PHP classes.
   * @param {TemplateIndex} templates - The project's templates.
   * @param {readonly string[]} folders - Absolute paths of the workspace folders, for
   *   `@used-by`.
   */
  constructor(
    private readonly php: PhpIndex,
    private readonly templates: TemplateIndex,
    private readonly folders: readonly string[]
  ) {
    this.inference = new TypeInference(php);
  }

  /**
   * Scope at the top of a template: what is inferred plus its `@var` lines.
   *
   * @param {string} filePath - Absolute path of the template.
   * @param {string} source - Text of the template.
   * @param {number} depth - How many includes were followed to get here.
   * @returns {Scope} The outermost scope.
   */
  rootScope(filePath: string, source: string, depth = 0): Scope {
    const root = this.inferScope(filePath, source, depth);
    for (const annotation of parseVarAnnotations(source, filePath)) {
      const { name } = annotation;
      // A `@var` without a type only names the variable, so keep the type that was found
      // for it.
      const known = annotation.type ? undefined : this.resolveInScope(root, name)?.type;
      // Remember where PHP sets it, for Go to Definition.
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
   *
   * @param {string} filePath - Absolute path of the template.
   * @param {string} source - Text of the template.
   * @param {number} depth - How many includes were followed to get here.
   * @returns {Scope} The scope, marked `partial` when some of what renders it is not
   *   known.
   */
  private inferScope(filePath: string, source: string, depth: number): Scope {
    // Rules 1 to 3.  They also end the search when the callers can't be followed any
    // further.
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

    // Rule 4: merge what the include is given everywhere it is used.  Beyond the limit,
    // callers are not read, so the result is incomplete.
    const merged = scope([]);
    const sites = this.templates.includeSites(template.name);
    merged.partial = sites.length > MAX_INCLUDE_SITES;
    for (const site of sites.slice(0, MAX_INCLUDE_SITES)) {
      const { filePath: caller, text } = site.template;
      // A template that includes itself says nothing new.
      if (caller === filePath) {
        continue;
      }
      // What the calling template can see at its include tag.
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

      // Add the arguments in the tag itself, as in `Title=$Heading`.
      const tag = scanTags(text).find((t) => t.start === site.offset)!;
      // Groups: name, and the `$` when the value is a variable.
      for (const arg of tag.args.matchAll(/(\w+)\s*=\s*(\$)?/g)) {
        // Only variables have a type to pass on.  Text and numbers stay unknown.
        const value = arg[2]
          ? parseLookup(text, tag.argsStart + arg.index + arg[0].length).segments
          : null;
        merged.args.set(arg[1], { type: (value && this.resolve(scopes, value)?.type) ?? UNKNOWN });
      }
    }
    // Several callers may give the same class.
    merged.type.classes = [...new Set(merged.type.classes)];
    return merged;
  }

  /**
   * Add what the classes give this template through `customise()`.
   *
   * A member of the class with the same name wins unless the data is sure to hide it.
   *
   * @param {Scope} root - The template's outermost scope, which is changed.
   * @param {string} template - Name of the template, e.g. `App/Card`.
   * @returns {void} Nothing.  The data is added to `root.args`.
   */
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
   *
   * @param {string} filePath - Absolute path of the template.
   * @param {string} source - Text of the template.
   * @returns {string[]} Full class names, without repeats unless `@used-by` lists a file
   *   twice.
   */
  renderersOf(filePath: string, source: string): string[] {
    // Rule 1: `@used-by` replaces everything else.
    const usedBy = resolveUsedByPaths(parseUsedBy(source), filePath, this.folders);
    if (usedBy.length > 0) {
      return usedBy.flatMap((p) => {
        // The file may be outside the indexed folders.
        this.php.ensureFile(p);
        return this.php.classesInFile(p).map((c) => c.fqcn);
      });
    }
    const template = describeTemplate(filePath);
    if (!template) {
      return [];
    }
    // Rules 2 and 3: classes that render it by name, and those it is named after.  An
    // include is not named after a class.
    const renderers = this.php.findRenderersOf(template.name).map((c) => c.fqcn);
    const named = template.type === 'Includes' ? [] : this.classesNamed(template.name);
    return [...new Set([...renderers, ...named].flatMap((c) => this.withController(c)))];
  }

  /**
   * Scopes enclosing `offset`, outermost first.  Never empty.
   *
   * @param {string} filePath - Absolute path of the template.
   * @param {string} source - Text of the template.
   * @param {number} offset - The offset to look at.
   * @param {number} depth - How many includes were followed to get here.
   * @returns {Scope[]} The scopes.
   */
  scopesAt(filePath: string, source: string, offset: number, depth = 0): Scope[] {
    return this.scopeFinder(filePath, source, depth)(offset);
  }

  /**
   * Like {@link scopesAt}, for looking up many offsets in one template.
   *
   * @param {string} filePath - Absolute path of the template.
   * @param {string} source - Text of the template.
   * @param {number} depth - How many includes were followed to get here.
   * @returns {ScopeFinder} A function that gives the scopes at an offset.
   */
  scopeFinder(filePath: string, source: string, depth = 0): ScopeFinder {
    const root = this.rootScope(filePath, source, depth);
    const { pairs, unclosed } = matchBlocks(source);
    // Blocks that change the scope, outermost first.  One that is still being typed has
    // no closing tag and runs to the end of the file.
    const blocks = [
      ...pairs.map(({ open, close }) => ({ open, end: close.start })),
      ...unclosed.map((open) => ({ open, end: Infinity })),
    ]
      .filter(({ open }) => /^(?:loop|control|with)$/.test(open.keyword))
      .sort((a, b) => a.open.start - b.open.start);
    // Each block's scope is worked out once, the first time an offset is inside it.
    const known = new Map<SsTag, Scope>();

    // Go inwards, because each block's scope depends on the ones around it.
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

  /**
   * The scope inside a `<% loop %>` or `<% with %>`.  A loop's is one item of the list.
   *
   * @param {string} source - Text of the template.
   * @param {SsTag} tag - The block's opening tag.
   * @param {readonly Scope[]} scopes - The scopes around the block, outermost first.
   * @returns {Scope} The new innermost scope.
   */
  private blockScope(source: string, tag: SsTag, scopes: readonly Scope[]): Scope {
    const isLoop = tag.keyword !== 'with';
    const current = scopes[scopes.length - 1];
    // Where the variable starts, with or without a `$`.
    const at = /^\s*\$?(?=[A-Za-z_])/.exec(tag.args);
    const target = at
      ? this.resolve(scopes, parseLookup(source, tag.argsStart + at[0].length).segments)?.type
      : current.type; // `<% loop %>` repeats the current scope.
    return {
      // A loop goes over the items, while `<% with $Posts %>` keeps the whole list.
      type: { ...target, classes: target?.classes ?? [], list: !isLoop && (target?.list ?? false) },
      args: new Map(),
      isLoop,
      partial: current.partial,
    };
  }

  /**
   * The indexed class behind a name in a {@link Type}.
   *
   * @param {string} fqcn - Full class name.
   * @returns {PhpClass | undefined} The class, or undefined when it is not indexed.
   */
  classNamed(fqcn: string): PhpClass | undefined {
    return this.php.get(fqcn);
  }

  /**
   * Follow a lookup through the scopes.  Null when any step is unknown.
   *
   * @param {readonly Scope[]} scopes - The scopes at the variable, outermost first.
   * @param {readonly Segment[]} segments - The names in the lookup.  With none, the
   *   result is the current item.
   * @returns {Resolved | null} What the last name stands for, or null.
   */
  resolve(scopes: readonly Scope[], segments: readonly Segment[]): Resolved | null {
    // `$Up` and `$Top` shorten the stack; reading a member moves away from it.
    let stack = scopes;
    /**
     * The current item of the innermost scope left in `stack`.
     *
     * @returns {Resolved} Its type and the scope itself.
     */
    const top = (): Resolved => {
      const last = stack[stack.length - 1];
      return { type: last.type, scope: last };
    };
    let current = top();
    /** True until a real member is read, i.e. while names can come from scope. */
    let atScope = true;

    for (const { name } of segments) {
      // `$Top` leaves only the outermost scope.  `$Up` drops one level but never the
      // last.
      if (atScope && (name === 'Up' || name === 'Top')) {
        stack = stack.slice(0, name === 'Top' ? 1 : Math.max(1, stack.length - 1));
        current = top();
        continue;
      }
      // `$Me` is the object itself.
      if (name === 'Me') {
        continue;
      }
      // The first real name can be an argument or global; later ones are members only.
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

  /**
   * Members offered on a type.  Lists offer the list class's own members.
   *
   * @param {Type} type - The type to list the members of.
   * @returns {PhpMember[]} The members, most specific first for each class.
   */
  membersOf(type: Type): PhpMember[] {
    const classes = type.list ? ['SilverStripe\\ORM\\DataList'] : type.classes;
    return classes.flatMap((c) => this.php.members(c));
  }

  /**
   * A name on its own: an argument, then a member of the current item, then a global.
   *
   * @param {Scope} current - The scope to look in.
   * @param {string} name - The name, without `$`.
   * @returns {Resolved | null} What was found, or null.
   */
  private resolveInScope(current: Scope, name: string): Resolved | null {
    // A type given in `@var` is more precise than the label found in PHP.
    const arg = current.args.get(name);
    if (arg) {
      return { ...arg, label: arg.annotation?.type ? undefined : arg.data?.type?.label };
    }
    const found = this.resolveOn(current.type, name);
    if (found) {
      return found;
    }
    // Many globals, such as `$BaseHref`, are known to exist but have no class.
    const global = GLOBAL_VARIABLES.find((v) => v.name === name);
    return global ? { type: global.type ? { classes: [global.type], list: false } : UNKNOWN } : null;
  }

  /**
   * A name after a dot.  Whatever comes from an inferred type is itself inferred.
   *
   * @param {Type} type - The type of what is before the dot.
   * @param {string} name - The name after it.
   * @returns {Resolved | null} What was found, or null.
   */
  private resolveOn(type: Type, name: string): Resolved | null {
    const found = this.memberOn(type, name);
    return found && type.isInferred ? { ...found, type: { ...found.type, isInferred: true } } : found;
  }

  /**
   * Find the member and work out its type, from the most to the least certain source: its
   * declaration or `$casting`, the known page lists, then its code.
   *
   * @param {Type} type - The type that has the member.
   * @param {string} name - The name as written in the template.
   * @returns {Resolved | null} The member and its type, or null when the type has no such
   *   member.
   */
  private memberOn(type: Type, name: string): Resolved | null {
    // `$Posts.First` is one item of the list.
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
    // Without a declared type, `$casting` may give one.
    const cast = member.type ?? members.find((m) => m.kind === 'casting' && m.name === name)?.type;
    const list = cast?.list ?? false;
    // The type names a class.
    if (cast?.name && cast.name !== 'static') {
      return { member, type: { classes: this.withController(cast.name, false), list } };
    }
    // `static` is whatever class the member was read on.
    if (cast?.name === 'static') {
      return { member, type: { classes: type.classes, list } };
    }
    // `Children()` and `Menu()` are untyped in PHP but always hold pages.
    const page = PAGE_VARIABLES.has(name) ? this.classesNamed('Page') : [];
    if (page.length === 0) {
      // Nothing declares it, so read the method's code, as the class that was asked about
      // rather than the parent it may come from.
      const self = type.classes.find((c) => this.php.members(c).includes(member)) ?? member.owner;
      const inferred = this.inference.returnType(member, self);
      if (inferred) {
        return { member, type: typeOf(inferred), label: inferred.label };
      }
    }
    return { member, type: { classes: page, list: list || page.length > 0 } };
  }

  /**
   * The type written in an annotation.  The namespace may be left out.
   *
   * A short name may match several classes, and then all of them are given.
   *
   * @param {string} raw - The type as written, e.g. `DataList<Person>`.
   * @returns {Type} The type, without classes when none is found.
   */
  private typeNamed(raw: string): Type {
    const ref = parseType(raw);
    if (!ref?.name) {
      return { classes: [], list: ref?.list ?? false };
    }
    const exact = this.php.get(ref.name);
    // Only guess by short name when no namespace was written.
    const found = exact ? [exact] : ref.name.includes('\\') ? [] : this.php.findByShortName(ref.name);
    return { classes: found.map((c) => c.fqcn), list: ref.list };
  }

  /**
   * Classes a template name stands for.  `Page_results` belongs to `Page`.
   *
   * @param {string} name - Name of the template, e.g. `App/HomePage`.
   * @returns {string[]} Full class names, or an empty array when there is none.
   */
  private classesNamed(name: string): string[] {
    // Try the whole name first, then without the action: `Page_results`, `Page`.
    for (const candidate of [name, name.replace(/_[^_/]*$/, '')]) {
      // `App/HomePage` is the class `App\HomePage`.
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

  /**
   * Pages render through their controller, which falls back to the page's members.
   *
   * @param {string} fqcn - Full class name of a page or controller.
   * @param {boolean} includeController - False to get the class alone, for values that
   *   are not rendered as a page.
   * @returns {string[]} The controller and the page, in that order, or only `fqcn` when
   *   it has no counterpart.
   */
  private withController(fqcn: string, includeController = true): string[] {
    if (includeController) {
      // From controller to page: `HomePageController` or `HomePage_Controller`.
      const page = /^(.+?)_?Controller$/.exec(fqcn)?.[1];
      const ownPage = page && this.php.get(page);
      if (ownPage) {
        return [fqcn, ownPage.fqcn];
      }
      // From page to controller.  A page without one uses its parent's.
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

/**
 * Turns what was inferred from PHP into a type, marked as inferred.
 *
 * @param {Inferred | null} inferred - The result, or null when nothing was found.
 * @returns {Type} The type, which is unknown for null.
 */
function typeOf(inferred: Inferred | null): Type {
  return inferred ? { classes: inferred.classes, list: inferred.list, isInferred: true } : UNKNOWN;
}

/**
 * A new scope for one object, without arguments.
 *
 * @param {string[]} classes - Full class names the object may be.
 * @returns {Scope} The scope.
 */
function scope(classes: string[]): Scope {
  return { type: { classes, list: false }, args: new Map(), isLoop: false, partial: false };
}
