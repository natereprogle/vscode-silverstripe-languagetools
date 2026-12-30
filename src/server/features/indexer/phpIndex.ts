/**
 * phpIndex.ts
 *
 * In-memory index of the project's PHP classes.
 *
 * Project files are added up front.  Framework and module classes are loaded
 * the first time something refers to them, using Composer's PSR-4 map, so
 * `$Title` on a page resolves into SilverStripe without scanning `vendor/`.
 */

import * as fs from 'fs';
import * as path from 'path';

import { parsePhp, type MemberKind, type PhpClass, type PhpMember } from './phpParser';

/**
 * Every indexed PHP class, with lookups by name, file and what it renders.
 *
 * Class names are lower case in every key, because PHP ignores their case.
 */
export class PhpIndex {
  /** Full class name → class. */
  private readonly classes = new Map<string, PhpClass>();
  /** Name without its namespace → keys of `classes`, as several may share it. */
  private readonly byShortName = new Map<string, Set<string>>();
  /** File path → keys of the classes declared in it, so that they can be removed again. */
  private readonly byFile = new Map<string, string[]>();
  /** Extensions applied from `_config/*.yml`: class → extensions, per file. */
  private readonly configExtensions = new Map<string, [string, string][]>();
  /** Composer's namespace prefixes and their folders, longest prefix first. */
  private readonly autoload: [prefix: string, dirs: string[]][] = [];

  /** Lookups that already failed, and flattened members.  Reset on change. */
  private readonly missing = new Set<string>();
  /** Class → members, including those of its parents, traits and extensions. */
  private readonly memberCache = new Map<string, PhpMember[]>();
  /** Class → lower-case method name → the method PHP would call. */
  private readonly methodCache = new Map<string, Map<string, PhpMember>>();
  /** Results of {@link composition}. */
  private readonly compositions = new Map<string, { classes: PhpClass[]; complete: boolean }>();
  /** Results of {@link isFullyKnown}. */
  private readonly fullyKnown = new Map<string, boolean>();
  /** Lower-case names project code gives to templates.  Built on first use. */
  private provided: Set<string> | null = null;
  /** Last parts of the strings in PHP that may name a template.  Built on first use. */
  private mentioned: Set<string> | null = null;
  /** Counts the changes; read through {@link revision}. */
  private changes = 0;

  /**
   * Goes up whenever anything may resolve differently, so that others know when to drop
   * what they derived from the index.
   *
   * @returns {number} The number of changes so far.
   */
  get revision(): number {
    return this.changes;
  }

  /**
   * How many classes are indexed, counting those loaded from `vendor/` on demand.
   *
   * @returns {number} The number of classes.
   */
  get size(): number {
    return this.classes.size;
  }

  /**
   * Whether a file has been indexed, even if it declares no classes.
   *
   * @param {string} filePath - Absolute path of the PHP file.
   * @returns {boolean} True when the file has been added and not removed since.
   */
  hasFile(filePath: string): boolean {
    return this.byFile.has(filePath);
  }

  /**
   * Index the classes in a PHP file, replacing what was known from it before.
   *
   * @param {string} filePath - Absolute path of the PHP file.
   * @param {string} content - The text of the file.
   * @returns {void} Nothing.  The index is updated in place.
   */
  addFile(filePath: string, content: string): void {
    // Classes that are no longer in the file must not linger.
    this.removeFile(filePath);
    const classes = parsePhp(content, filePath);
    // Make each class findable by its full name and by its short one.
    for (const cls of classes) {
      const key = cls.fqcn.toLowerCase();
      this.classes.set(key, cls);
      const short = cls.shortName.toLowerCase();
      if (!this.byShortName.has(short)) {
        this.byShortName.set(short, new Set());
      }
      this.byShortName.get(short)!.add(key);
    }
    // Set even without classes, so that `hasFile` is true for it.
    this.byFile.set(filePath, classes.map((c) => c.fqcn.toLowerCase()));
    this.resetCaches();
  }

  /**
   * Load a file that sits outside the indexed folders, if not yet loaded.  Does nothing
   * when it can't be read.
   *
   * @param {string} filePath - Absolute path of the PHP file.
   * @returns {void} Nothing.  The index is updated in place.
   */
  ensureFile(filePath: string): void {
    const content = this.hasFile(filePath) ? null : readText(filePath);
    if (content !== null) {
      this.addFile(filePath, content);
    }
  }

  /**
   * Forget the classes, or the YAML config, that came from a file.
   *
   * @param {string} filePath - Absolute path of the file.  May be one that was never
   *   indexed.
   * @returns {void} Nothing.  The index is updated in place.
   */
  removeFile(filePath: string): void {
    for (const key of this.byFile.get(filePath) ?? []) {
      const cls = this.classes.get(key);
      // When two files declare the same class, the last one added owns the entry.  Only
      // remove it if that is this file.
      if (cls?.filePath === filePath) {
        this.classes.delete(key);
        this.byShortName.get(cls.shortName.toLowerCase())?.delete(key);
      }
    }
    this.byFile.delete(filePath);
    this.configExtensions.delete(filePath);
    this.resetCaches();
  }

  /**
   * Read `extensions:` from a SilverStripe YAML config file.
   *
   * @param {string} filePath - Absolute path of the YAML file.
   * @param {string} content - The text of the file.
   * @returns {void} Nothing.  The index is updated in place.
   */
  addConfigFile(filePath: string, content: string): void {
    this.configExtensions.set(filePath, parseConfigExtensions(content));
    this.resetCaches();
  }

  /**
   * Register the packages in `<root>/vendor` for on-demand loading.
   *
   * @param {string} root - Folder that contains `vendor/`.
   * @returns {void} Nothing.  Adds to `autoload`, or leaves it as is without Composer's
   *   map.
   */
  addComposerRoot(root: string): void {
    const vendor = path.join(root, 'vendor');
    const map = readText(path.join(vendor, 'composer', 'autoload_psr4.php')) ?? '';
    // Each entry looks like `'App\\' => array($baseDir . '/app/src')`.  Groups: the
    // namespace prefix, and the code of the array.
    for (const m of map.matchAll(/'([^']+)'\s*=>\s*array\(([^)]*)\)/g)) {
      // `$vendorDir` is the vendor folder and `$baseDir` the root of the site.
      const dirs = [...m[2].matchAll(/\$(baseDir|vendorDir)\s*\.\s*'([^']*)'/g)].map((d) =>
        path.join(d[1] === 'vendorDir' ? vendor : root, d[2])
      );
      // The prefix is a PHP string, in which each backslash is written twice.
      this.autoload.push([m[1].replace(/\\\\/g, '\\'), dirs]);
    }
    // Longest first, so that the most specific prefix is tried before a general one.
    this.autoload.sort((a, b) => b[0].length - a[0].length);
    this.resetCaches();
  }

  /**
   * A class by its full name.  Loads it from `vendor/` if it is not indexed yet.
   *
   * @param {string} fqcn - Full class name, without a leading backslash.
   * @returns {PhpClass | undefined} The class, or undefined when no file for it could be
   *   found.
   */
  get(fqcn: string): PhpClass | undefined {
    const key = fqcn.toLowerCase();
    const known = this.classes.get(key);
    // A failed lookup is remembered, so the disk is only searched once.
    if (known || this.missing.has(key)) {
      return known;
    }
    // PSR-4: the namespace below the prefix is the path below its folder.
    for (const [prefix, dirs] of this.autoload) {
      if (!fqcn.startsWith(prefix)) {
        continue;
      }
      const relative = `${fqcn.slice(prefix.length).replace(/\\/g, path.sep)}.php`;
      for (const dir of dirs) {
        const filePath = path.join(dir, relative);
        const content = readText(filePath);
        if (content !== null) {
          this.addFile(filePath, content);
          // Undefined if the file turned out not to declare the class.
          return this.classes.get(key);
        }
      }
    }
    this.missing.add(key);
    return undefined;
  }

  /**
   * Classes with this name in any namespace.
   *
   * @param {string} name - Class name without its namespace, in any case.
   * @returns {PhpClass[]} The matching classes; empty when there are none.
   */
  findByShortName(name: string): PhpClass[] {
    return [...(this.byShortName.get(name.toLowerCase()) ?? [])].map((k) => this.classes.get(k)!);
  }

  /**
   * The classes a file declares, in the order they appear.
   *
   * @param {string} filePath - Absolute path of the PHP file.
   * @returns {PhpClass[]} The classes; empty when the file is not indexed.
   */
  classesInFile(filePath: string): PhpClass[] {
    return (this.byFile.get(filePath) ?? [])
      .map((key) => this.classes.get(key))
      .filter((cls): cls is PhpClass => cls !== undefined);
  }

  /**
   * Classes that render `template`, e.g. with `renderWith('App/Card')`.
   *
   * @param {string} template - Template name as `normaliseName` gives it.
   * @returns {PhpClass[]} The classes that name it; empty when there are none.
   */
  findRenderersOf(template: string): PhpClass[] {
    return [...this.classes.values()].filter((c) => c.templates.includes(template));
  }

  /**
   * The class followed by its ancestors, nearest first.
   *
   * @param {string} fqcn - Full class name.
   * @returns {PhpClass[]} The chain up to the last class that could be found. Empty when
   *   the class itself is unknown.
   */
  ancestry(fqcn: string): PhpClass[] {
    const chain: PhpClass[] = [];
    let cls = this.get(fqcn);
    // Stop at a class seen before: code being edited may extend itself.
    while (cls && !chain.includes(cls)) {
      chain.push(cls);
      cls = cls.parent ? this.get(cls.parent) : undefined;
    }
    return chain;
  }

  /**
   * Every member available on a class, most specific first.
   *
   * @param {string} fqcn - Full class name.
   * @returns {PhpMember[]} Members of the class, its parents, traits and extensions.
   *   Names may occur more than once, and the first is the one that applies.
   */
  members(fqcn: string): PhpMember[] {
    const key = fqcn.toLowerCase();
    let members = this.memberCache.get(key);
    if (!members) {
      members = this.composition(fqcn).classes.flatMap((c) => c.members);
      this.memberCache.set(key, members);
    }
    return members;
  }

  /**
   * The method PHP would call on a class.
   *
   * @param {string} fqcn - Full class name.
   * @param {string} name - Method name, in any case.
   * @returns {PhpMember | undefined} The method, or undefined when the class has none by
   *   that name.
   */
  method(fqcn: string, name: string): PhpMember | undefined {
    const key = lower(fqcn);
    let methods = this.methodCache.get(key);
    if (!methods) {
      methods = new Map();
      // Members come most specific first, so the first of each name overrides the rest.
      for (const member of this.members(fqcn)) {
        if (member.kind === 'method' && !methods.has(lower(member.name))) {
          methods.set(lower(member.name), member);
        }
      }
      this.methodCache.set(key, methods);
    }
    return methods.get(lower(name));
  }

  /**
   * Whether {@link members} is everything a template can read, so that a name missing from
   * it is a mistake.  False when a parent, trait or extension is not indexed, or when any
   * of them answers names at runtime.
   *
   * @param {string} fqcn - Full class name.
   * @returns {boolean} True when a missing name can safely be called missing.
   */
  isFullyKnown(fqcn: string): boolean {
    const key = fqcn.toLowerCase();
    let known = this.fullyKnown.get(key);
    if (known === undefined) {
      const { classes, complete } = this.composition(fqcn);
      // The framework's own `__get` only reads members that are indexed.
      known = complete && !classes.some((c) => c.isDynamic && !isFramework(c));
      this.fullyKnown.set(key, known);
    }
    return known;
  }

  /**
   * Indexed classes that extend `fqcn`, directly or not.
   *
   * @param {string} fqcn - Full class name.
   * @returns {PhpClass[]} The subclasses, without the class itself.
   */
  descendants(fqcn: string): PhpClass[] {
    const wanted = fqcn.toLowerCase();
    return [...this.classes.values()].filter(
      // A class is in its own ancestry, so that one is left out.
      (c) => c.parent && this.ancestry(c.fqcn).some((a) => a !== c && a.fqcn.toLowerCase() === wanted)
    );
  }

  /**
   * Whether any project code gives a template something called `name`.
   *
   * @param {string} name - Variable name without the `$`, in any case.
   * @returns {boolean} True when some class may set it at runtime.
   */
  mayProvide(name: string): boolean {
    // The framework's own names say nothing about this project.
    this.provided ??= new Set(
      [...this.classes.values()].filter((c) => !isFramework(c)).flatMap((c) => c.providedNames.map(lower))
    );
    return this.provided.has(lower(name));
  }

  /**
   * Whether a string in the project's PHP names this template.
   *
   * @param {string} name - Template name.  Only the part after the last slash is
   *   compared.
   * @returns {boolean} True when some string ends in that name.
   */
  mentionsTemplate(name: string): boolean {
    /**
     * The last part of a path or class name: `App\Card` and `App/Card` give `card`.
     *
     * @param {string} s - Template or class name, with either kind of slash.
     * @returns {string} That part in lower case.
     */
    const last = (s: string): string => lower(s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1));
    this.mentioned ??= new Set([...this.classes.values()].flatMap((c) => c.literals.map(last)));
    return this.mentioned.has(last(name));
  }

  /**
   * A class with its ancestors, traits and extensions, most specific first.
   *
   * @param {string} fqcn - Full class name.
   * @returns {PhpClass[]} The classes that could be found.
   */
  composedOf(fqcn: string): PhpClass[] {
    return this.composition(fqcn).classes;
  }

  /**
   * Gathers a class with everything merged into it.
   *
   * @param {string} fqcn - Full class name.
   * @returns {{ classes: PhpClass[]; complete: boolean }} `classes` in order of
   *   precedence.  `complete` is false when a parent, trait or extension could not be
   *   found.
   */
  private composition(fqcn: string): { classes: PhpClass[]; complete: boolean } {
    const known = this.compositions.get(lower(fqcn));
    if (known) {
      return known;
    }
    const seen = new Set<PhpClass>();
    let complete = true;
    /**
     * Add a class, its ancestors, and whatever is mixed into each of them.
     *
     * @param {string} name - Full name of the class, trait or extension.
     * @returns {void} Nothing.  Adds to `seen` and may clear `complete`.
     */
    const visit = (name: string): void => {
      const chain = this.ancestry(name);
      const last = chain[chain.length - 1];
      // The chain is whole when it ends at a class without a parent.  A parent that is
      // already in it means the classes extend each other in a circle.
      complete &&= last !== undefined && (last.parent === null || chain.some((c) => c.fqcn === last.parent));
      for (const cls of chain) {
        // Mixins share ancestors, and may refer back to the class.
        if (seen.has(cls)) {
          continue;
        }
        seen.add(cls);
        for (const mixin of [...cls.mixins, ...this.extensionsFor(cls.fqcn)]) {
          // Drops a suffix such as `.versioned` in `Versioned.versioned`.
          visit(mixin.split('.')[0]);
        }
      }
    };
    visit(fqcn);
    // Set last: visiting may load classes, which clears what is cached.
    const result = { classes: [...seen], complete };
    this.compositions.set(lower(fqcn), result);
    return result;
  }

  /**
   * Members with a matching name on any project class.
   *
   * @param {string} name - Name as written in a template, without the `$`.
   * @returns {PhpMember[]} At most one member per class, not counting what it inherits.
   */
  findMembersAnywhere(name: string): PhpMember[] {
    return [...this.classes.values()].flatMap((cls) => findMember(cls.members, name) ?? []);
  }

  /**
   * Extensions that YAML config applies to a class.
   *
   * @param {string} fqcn - Full class name, in any case.
   * @returns {string[]} Extension names as written in the config.
   */
  private extensionsFor(fqcn: string): string[] {
    const out: string[] = [];
    for (const entries of this.configExtensions.values()) {
      for (const [target, extension] of entries) {
        if (target.toLowerCase() === fqcn.toLowerCase()) {
          out.push(extension);
        }
      }
    }
    return out;
  }

  /**
   * Called on every change.  One changed class can affect any other, so everything derived
   * is dropped.
   *
   * @returns {void} Nothing.  Clears the caches and raises {@link revision}.
   */
  private resetCaches(): void {
    this.changes += 1;
    this.missing.clear();
    this.memberCache.clear();
    this.methodCache.clear();
    this.compositions.clear();
    this.fullyKnown.clear();
    this.provided = null;
    this.mentioned = null;
  }
}

/**
 * Lower case, as PHP compares class and method names.
 *
 * @param {string} s - Any name.
 * @returns {string} The name in lower case.
 */
const lower = (s: string): string => s.toLowerCase();

/**
 * Whether a class belongs to SilverStripe itself, going by its namespace.
 *
 * @param {PhpClass} cls - The class to check.
 * @returns {boolean} True for anything below `SilverStripe\`.
 */
function isFramework({ fqcn }: PhpClass): boolean {
  return fqcn.startsWith('SilverStripe\\');
}

/**
 * Find the member a template name refers to.  `$Foo` can be a field, a `Foo()` method, or
 * a `getFoo()` getter; PHP method names are case-insensitive.
 *
 * @param {readonly PhpMember[]} members - Members to search, most specific first.
 * @param {string} name - Name as written in the template, without the `$`.
 * @returns {PhpMember | undefined} The member, or undefined when none matches.
 */
export function findMember(members: readonly PhpMember[], name: string): PhpMember | undefined {
  const lower = name.toLowerCase();
  /**
   * The first member with exactly this name and one of these kinds.
   *
   * @param {string} wanted - Member name in lower case.
   * @param {MemberKind[]} kinds - Kinds that count.
   * @returns {PhpMember | undefined} The member, or undefined when none matches.
   */
  const find = (wanted: string, ...kinds: MemberKind[]): PhpMember | undefined =>
    members.find((m) => kinds.includes(m.kind) && m.name.toLowerCase() === wanted);
  return (
    // Best match first.  Casting is last: it only describes a member declared elsewhere.
    find(lower, 'db', 'relation', 'property') ??
    find(lower, 'method') ??
    find(`get${lower}`, 'method') ??
    find(`is${lower}`, 'method') ??
    find(`has${lower}`, 'method') ??
    find(lower, 'casting')
  );
}

/**
 * Minimal reader for the one YAML shape we need: `Class: extensions: [...]`.
 *
 * @param {string} yaml - Text of a config file.
 * @returns {[string, string][]} A `[class, extension]` pair for each extension applied.
 */
export function parseConfigExtensions(yaml: string): [string, string][] {
  const out: [string, string][] = [];
  /** The class whose config the current lines belong to; empty when it isn't one. */
  let target = '';
  /** Indentation of the `extensions:` key while inside its list, else -1. */
  let keyIndent = -1;
  for (const line of yaml.split(/\r?\n/)) {
    // Drop comments, and skip lines with nothing else on them.
    const content = line.replace(/\s+#.*$|^#.*$/, '').trimEnd();
    if (content.trim() === '') {
      continue;
    }
    // Indentation tells what a line is: a class, its `extensions:` key, or an item.
    const indent = content.length - content.trimStart().length;
    if (indent === 0) {
      // `App\Page:`, perhaps in quotes.  Group 1 is the class name.
      target = /^['"]?([\w\\]+)['"]?\s*:$/.exec(content)?.[1].replace(/\\\\/g, '\\') ?? '';
      keyIndent = -1;
    } else if (/^\s*extensions\s*:$/.test(content)) {
      keyIndent = indent;
    } else if (keyIndent !== -1) {
      // Matches `- App\Ext`, `name: App\Ext` and `- name: App\Ext`, perhaps in quotes.
      // Group 1 is the extension.
      const item = /^\s*(?:-\s*)?(?:['"]?[\w-]+['"]?\s*:\s*)?['"]?([\w\\]+)/.exec(content);
      // YAML allows the dashes of a list at the same level as its key.
      const isItem = indent > keyIndent || (indent === keyIndent && /^\s*-/.test(content));
      if (!isItem) {
        // Another key at this level or above ends the list.
        keyIndent = -1;
      } else if (item && target) {
        out.push([target, item[1].replace(/\\\\/g, '\\')]);
      }
    }
  }
  return out;
}

/**
 * Read a file that may not exist.
 *
 * @param {string} filePath - Absolute path of the file.
 * @returns {string | null} Its text, or null when it can't be read for any reason.
 */
function readText(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch {
    return null;
  }
}
