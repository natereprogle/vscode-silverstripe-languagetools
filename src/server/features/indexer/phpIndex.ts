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

export class PhpIndex {
  private readonly classes = new Map<string, PhpClass>();
  private readonly byShortName = new Map<string, Set<string>>();
  private readonly byFile = new Map<string, string[]>();
  /** Extensions applied from `_config/*.yml`: class → extensions, per file. */
  private readonly configExtensions = new Map<string, [string, string][]>();
  private readonly autoload: [prefix: string, dirs: string[]][] = [];

  /** Lookups that already failed, and flattened members.  Reset on change. */
  private readonly missing = new Set<string>();
  private readonly memberCache = new Map<string, PhpMember[]>();
  private readonly methodCache = new Map<string, Map<string, PhpMember>>();
  private readonly compositions = new Map<string, { classes: PhpClass[]; complete: boolean }>();
  private readonly fullyKnown = new Map<string, boolean>();
  private provided: Set<string> | null = null;
  private mentioned: Set<string> | null = null;
  private changes = 0;

  /** Goes up whenever anything may resolve differently. */
  get revision(): number {
    return this.changes;
  }

  get size(): number {
    return this.classes.size;
  }

  hasFile(filePath: string): boolean {
    return this.byFile.has(filePath);
  }

  addFile(filePath: string, content: string): void {
    this.removeFile(filePath);
    const classes = parsePhp(content, filePath);
    for (const cls of classes) {
      const key = cls.fqcn.toLowerCase();
      this.classes.set(key, cls);
      const short = cls.shortName.toLowerCase();
      if (!this.byShortName.has(short)) {
        this.byShortName.set(short, new Set());
      }
      this.byShortName.get(short)!.add(key);
    }
    this.byFile.set(filePath, classes.map((c) => c.fqcn.toLowerCase()));
    this.resetCaches();
  }

  /** Load a file that sits outside the indexed folders, if not yet loaded. */
  ensureFile(filePath: string): void {
    const content = this.hasFile(filePath) ? null : readText(filePath);
    if (content !== null) {
      this.addFile(filePath, content);
    }
  }

  removeFile(filePath: string): void {
    for (const key of this.byFile.get(filePath) ?? []) {
      const cls = this.classes.get(key);
      if (cls?.filePath === filePath) {
        this.classes.delete(key);
        this.byShortName.get(cls.shortName.toLowerCase())?.delete(key);
      }
    }
    this.byFile.delete(filePath);
    this.configExtensions.delete(filePath);
    this.resetCaches();
  }

  /** Read `extensions:` from a SilverStripe YAML config file. */
  addConfigFile(filePath: string, content: string): void {
    this.configExtensions.set(filePath, parseConfigExtensions(content));
    this.resetCaches();
  }

  /** Register the packages in `<root>/vendor` for on-demand loading. */
  addComposerRoot(root: string): void {
    const vendor = path.join(root, 'vendor');
    const map = readText(path.join(vendor, 'composer', 'autoload_psr4.php')) ?? '';
    for (const m of map.matchAll(/'([^']+)'\s*=>\s*array\(([^)]*)\)/g)) {
      const dirs = [...m[2].matchAll(/\$(baseDir|vendorDir)\s*\.\s*'([^']*)'/g)].map((d) =>
        path.join(d[1] === 'vendorDir' ? vendor : root, d[2])
      );
      this.autoload.push([m[1].replace(/\\\\/g, '\\'), dirs]);
    }
    this.autoload.sort((a, b) => b[0].length - a[0].length);
    this.resetCaches();
  }

  get(fqcn: string): PhpClass | undefined {
    const key = fqcn.toLowerCase();
    const known = this.classes.get(key);
    if (known || this.missing.has(key)) {
      return known;
    }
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
          return this.classes.get(key);
        }
      }
    }
    this.missing.add(key);
    return undefined;
  }

  /** Classes with this name in any namespace. */
  findByShortName(name: string): PhpClass[] {
    return [...(this.byShortName.get(name.toLowerCase()) ?? [])].map((k) => this.classes.get(k)!);
  }

  classesInFile(filePath: string): PhpClass[] {
    return (this.byFile.get(filePath) ?? [])
      .map((key) => this.classes.get(key))
      .filter((cls): cls is PhpClass => cls !== undefined);
  }

  /** Classes that render `template`, e.g. with `renderWith('App/Card')`. */
  findRenderersOf(template: string): PhpClass[] {
    return [...this.classes.values()].filter((c) => c.templates.includes(template));
  }

  /** The class followed by its ancestors, nearest first. */
  ancestry(fqcn: string): PhpClass[] {
    const chain: PhpClass[] = [];
    let cls = this.get(fqcn);
    while (cls && !chain.includes(cls)) {
      chain.push(cls);
      cls = cls.parent ? this.get(cls.parent) : undefined;
    }
    return chain;
  }

  /** Every member available on a class, most specific first. */
  members(fqcn: string): PhpMember[] {
    const key = fqcn.toLowerCase();
    let members = this.memberCache.get(key);
    if (!members) {
      members = this.composition(fqcn).classes.flatMap((c) => c.members);
      this.memberCache.set(key, members);
    }
    return members;
  }

  /** The method PHP would call on a class. */
  method(fqcn: string, name: string): PhpMember | undefined {
    const key = lower(fqcn);
    let methods = this.methodCache.get(key);
    if (!methods) {
      methods = new Map();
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
   * Whether {@link members} is everything a template can read, so that a name
   * missing from it is a mistake.  False when a parent, trait or extension is
   * not indexed, or when any of them answers names at runtime.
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

  /** Indexed classes that extend `fqcn`, directly or not. */
  descendants(fqcn: string): PhpClass[] {
    const wanted = fqcn.toLowerCase();
    return [...this.classes.values()].filter(
      (c) => c.parent && this.ancestry(c.fqcn).some((a) => a !== c && a.fqcn.toLowerCase() === wanted)
    );
  }

  /** Whether any project code gives a template something called `name`. */
  mayProvide(name: string): boolean {
    this.provided ??= new Set(
      [...this.classes.values()].filter((c) => !isFramework(c)).flatMap((c) => c.providedNames.map(lower))
    );
    return this.provided.has(lower(name));
  }

  /** Whether a string in the project's PHP names this template. */
  mentionsTemplate(name: string): boolean {
    const last = (s: string): string => lower(s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1));
    this.mentioned ??= new Set([...this.classes.values()].flatMap((c) => c.literals.map(last)));
    return this.mentioned.has(last(name));
  }

  /** A class with its ancestors, traits and extensions, most specific first. */
  composedOf(fqcn: string): PhpClass[] {
    return this.composition(fqcn).classes;
  }

  private composition(fqcn: string): { classes: PhpClass[]; complete: boolean } {
    const known = this.compositions.get(lower(fqcn));
    if (known) {
      return known;
    }
    const seen = new Set<PhpClass>();
    let complete = true;
    const visit = (name: string): void => {
      const chain = this.ancestry(name);
      const last = chain[chain.length - 1];
      complete &&= last !== undefined && (last.parent === null || chain.some((c) => c.fqcn === last.parent));
      for (const cls of chain) {
        if (seen.has(cls)) {
          continue;
        }
        seen.add(cls);
        for (const mixin of [...cls.mixins, ...this.extensionsFor(cls.fqcn)]) {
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

  /** Members with a matching name on any project class. */
  findMembersAnywhere(name: string): PhpMember[] {
    return [...this.classes.values()].flatMap((cls) => findMember(cls.members, name) ?? []);
  }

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

const lower = (s: string): string => s.toLowerCase();

function isFramework({ fqcn }: PhpClass): boolean {
  return fqcn.startsWith('SilverStripe\\');
}

/**
 * Find the member a template name refers to.  `$Foo` can be a field, a `Foo()`
 * method, or a `getFoo()` getter; PHP method names are case-insensitive.
 */
export function findMember(members: readonly PhpMember[], name: string): PhpMember | undefined {
  const lower = name.toLowerCase();
  const find = (wanted: string, ...kinds: MemberKind[]): PhpMember | undefined =>
    members.find((m) => kinds.includes(m.kind) && m.name.toLowerCase() === wanted);
  return (
    find(lower, 'db', 'relation', 'property') ??
    find(lower, 'method') ??
    find(`get${lower}`, 'method') ??
    find(`is${lower}`, 'method') ??
    find(`has${lower}`, 'method') ??
    find(lower, 'casting')
  );
}

/** Minimal reader for the one YAML shape we need: `Class: extensions: [...]`. */
export function parseConfigExtensions(yaml: string): [string, string][] {
  const out: [string, string][] = [];
  let target = '';
  let keyIndent = -1;
  for (const line of yaml.split(/\r?\n/)) {
    const content = line.replace(/\s+#.*$|^#.*$/, '').trimEnd();
    if (content.trim() === '') {
      continue;
    }
    const indent = content.length - content.trimStart().length;
    if (indent === 0) {
      target = /^['"]?([\w\\]+)['"]?\s*:$/.exec(content)?.[1].replace(/\\\\/g, '\\') ?? '';
      keyIndent = -1;
    } else if (/^\s*extensions\s*:$/.test(content)) {
      keyIndent = indent;
    } else if (keyIndent !== -1) {
      const item = /^\s*(?:-\s*)?(?:['"]?[\w-]+['"]?\s*:\s*)?['"]?([\w\\]+)/.exec(content);
      const isItem = indent > keyIndent || (indent === keyIndent && /^\s*-/.test(content));
      if (!isItem) {
        keyIndent = -1;
      } else if (item && target) {
        out.push([target, item[1].replace(/\\\\/g, '\\')]);
      }
    }
  }
  return out;
}

function readText(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch {
    return null;
  }
}
