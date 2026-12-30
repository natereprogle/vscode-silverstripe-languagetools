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

export class UsageIndex {
  private members: Map<string, Location[]> | null = null;
  private renderers: Map<string, string[]> | null = null;

  constructor(
    private readonly model: TemplateModel,
    private readonly templates: TemplateIndex
  ) {}

  /**
   * @param live Unsaved text of open templates, by path, which replaces what
   *             is on disk.
   */
  ofMember(member: Pick<PhpMember, 'owner' | 'name'>, live?: ReadonlyMap<string, string>): Location[] {
    const key = memberKey(member);
    const saved = this.allMembers().get(key) ?? [];
    if (!live || live.size === 0) {
      return saved;
    }
    const uris = new Set([...live.keys()].map((p) => URI.file(p).toString()));
    return [
      ...saved.filter((l) => !uris.has(l.uri)),
      ...[...live].flatMap(([filePath, text]) => this.collect(filePath, text).get(key) ?? []),
    ];
  }

  /** Templates a class renders, not counting those it only reaches by include. */
  renderedBy(fqcn: string): string[] {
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

  /** Templates in `vendor/` are left out: nobody edits what they use. */
  private projectTemplates(): { filePath: string; text: string }[] {
    return [...this.templates.all()].filter((t) => !isVendor(t.filePath));
  }

  private collect(filePath: string, text: string): Map<string, Location[]> {
    const found = new Map<string, Location[]>();
    const uri = URI.file(filePath).toString();
    const document = TextDocument.create(uri, 'silverstripe', 0, text);
    const scopesAt = this.model.scopeFinder(filePath, text);
    for (const { segments, start } of allLookups(text)) {
      const scopes = scopesAt(start);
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

export function isVendor(filePath: string): boolean {
  return /[\\/]vendor[\\/]/.test(filePath);
}

function memberKey({ owner, name }: Pick<PhpMember, 'owner' | 'name'>): string {
  return `${owner}::${name}`.toLowerCase();
}

function append<T>(map: Map<string, T[]>, key: string, values: readonly T[]): void {
  const known = map.get(key);
  if (known) {
    known.push(...values);
  } else {
    map.set(key, [...values]);
  }
}
