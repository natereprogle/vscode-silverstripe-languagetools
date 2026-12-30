/**
 * usageIndex.ts
 *
 * Where templates use each PHP member and each include, for Find All References
 * and the "Used in 3 templates" links.
 *
 * Built the first time something asks.  `project.ts` replaces the whole index
 * when a file changes, because editing one class can change what a name means
 * in any template.
 */

import type { Location } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { allLookups } from '../template/lookup';
import type { TemplateModel } from '../template/templateModel';
import type { PhpMember } from './phpParser';
import type { TemplateIndex } from './templateIndex';

/** Usages of PHP members, and the templates each class renders. */
export class UsageIndex {
  /**
   * {@link memberKey} → where it is used.  This and `renderers` are keyed in lower case
   * and null until first asked for.
   */
  private members: Map<string, Location[]> | null = null;
  /** Class name → paths of the templates it renders. */
  private renderers: Map<string, string[]> | null = null;

  /**
   * Costs nothing by itself: templates are only read when something is asked.
   *
   * @param {TemplateModel} model - Says what each variable in a template refers to.
   * @param {TemplateIndex} templates - The templates to search.
   */
  constructor(
    private readonly model: TemplateModel,
    private readonly templates: TemplateIndex
  ) {}

  /**
   * Where templates use a PHP member.
   *
   * @param {Pick<PhpMember, 'owner' | 'name'>} member - The member, named by its
   *   declaring class.
   * @param {ReadonlyMap<string, string>} live - Unsaved text of open templates, by path,
   *   which replaces what is on disk.
   * @returns {Location[]} The location of each use; empty when there are none.
   */
  ofMember(member: Pick<PhpMember, 'owner' | 'name'>, live?: ReadonlyMap<string, string>): Location[] {
    const key = memberKey(member);
    const saved = this.allMembers().get(key) ?? [];
    if (!live || live.size === 0) {
      return saved;
    }
    // What was indexed for an open template may be outdated, so leave that out and read
    // its current text instead.
    const uris = new Set([...live.keys()].map((p) => URI.file(p).toString()));
    return [
      ...saved.filter((l) => !uris.has(l.uri)),
      ...[...live].flatMap(([filePath, text]) => this.collect(filePath, text).get(key) ?? []),
    ];
  }

  /**
   * Templates a class renders, not counting those it only reaches by include.
   *
   * @param {string} fqcn - Full class name, in any case.
   * @returns {string[]} Absolute paths of the templates; empty when there are none.
   */
  renderedBy(fqcn: string): string[] {
    // The model answers which classes render a template; turn that around, once.
    if (!this.renderers) {
      this.renderers = new Map();
      for (const { filePath, text } of this.projectTemplates()) {
        for (const cls of this.model.renderersOf(filePath, text)) {
          append(this.renderers, cls.toLowerCase(), [filePath]);
        }
      }
    }
    return this.renderers.get(fqcn.toLowerCase()) ?? [];
  }

  /**
   * Uses of every member in the saved templates, collected on the first call.
   *
   * @returns {Map<string, Location[]>} The value of `members`, never null.
   */
  private allMembers(): Map<string, Location[]> {
    if (!this.members) {
      this.members = new Map();
      for (const { filePath, text } of this.projectTemplates()) {
        for (const [key, locations] of this.collect(filePath, text)) {
          append(this.members, key, locations);
        }
      }
    }
    return this.members;
  }

  /**
   * Templates in `vendor/` are left out: nobody edits what they use.
   *
   * @returns {{ filePath: string; text: string }[]} The path and saved text of each
   *   remaining template.
   */
  private projectTemplates(): { filePath: string; text: string }[] {
    return [...this.templates.all()].filter((t) => !isVendor(t.filePath));
  }

  /**
   * Every PHP member one template uses.  In `$A.B.C`, each part counts as a use of its
   * own.
   *
   * @param {string} filePath - Absolute path of the template, which decides its class.
   * @param {string} text - Its text, saved or not.
   * @returns {Map<string, Location[]>} Location lists by {@link memberKey}: where in this
   *   template it is used.
   */
  private collect(filePath: string, text: string): Map<string, Location[]> {
    const found = new Map<string, Location[]>();
    const uri = URI.file(filePath).toString();
    // Only needed to turn offsets into lines and characters.
    const document = TextDocument.create(uri, 'silverstripe', 0, text);
    const scopesAt = this.model.scopeFinder(filePath, text);
    for (const { segments, start } of allLookups(text)) {
      const scopes = scopesAt(start);
      // Resolve `$A`, then `$A.B`, then `$A.B.C`, and note the member each one ends at.
      segments.forEach((segment, i) => {
        const member = this.model.resolve(scopes, segments.slice(0, i + 1))?.member;
        if (member) {
          const range = {
            start: document.positionAt(segment.start),
            end: document.positionAt(segment.end),
          };
          append(found, memberKey(member), [{ uri, range }]);
        }
      });
    }
    return found;
  }
}

/**
 * Whether a file belongs to an installed package rather than the project.
 *
 * @param {string} filePath - Path with either kind of slash.
 * @returns {boolean} True when a folder in it is called `vendor`.
 */
export function isVendor(filePath: string): boolean {
  return /[\\/]vendor[\\/]/.test(filePath);
}

/**
 * The key a member is stored under.
 *
 * @param {Pick<PhpMember, 'owner' | 'name'>} member - The member, named by its declaring
 *   class.
 * @returns {string} `class::member` in lower case.
 */
function memberKey({ owner, name }: Pick<PhpMember, 'owner' | 'name'>): string {
  return `${owner}::${name}`.toLowerCase();
}

/**
 * Add to the list under a key, starting one if there is none.
 *
 * @param {Map<string, T[]>} map - The map to add to.
 * @param {string} key - The key to add under.
 * @param {readonly T[]} values - What to add.  Copied, so the list itself is not kept.
 * @returns {void} Nothing.  Changes `map`.
 */
function append<T>(map: Map<string, T[]>, key: string, values: readonly T[]): void {
  const known = map.get(key);
  if (known) {
    known.push(...values);
  } else {
    map.set(key, [...values]);
  }
}
