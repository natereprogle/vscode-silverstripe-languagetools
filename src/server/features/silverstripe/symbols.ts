/**
 * symbols.ts
 *
 * The Outline and breadcrumbs of a template (its blocks and includes), and
 * templates by name for Go to Symbol in Workspace.
 */

import {
  SymbolKind,
  type DocumentSymbol,
  type WorkspaceSymbol,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { matchBlocks, scanTags, type SsTag } from '../../util/ssTags';
import type { TemplateIndex } from '../indexer/templateIndex';

const MAX_WORKSPACE_SYMBOLS = 200;

export function getDocumentSymbols(document: TextDocument): DocumentSymbol[] {
  const source = document.getText();
  const tags = scanTags(source);
  const { pairs, unclosed } = matchBlocks(source, tags);
  const endOf = new Map<SsTag, number>([
    ...pairs.map((p): [SsTag, number] => [p.open, p.close.end]),
    ...unclosed.map((t): [SsTag, number] => [t, t.end]),
  ]);

  const root: DocumentSymbol[] = [];
  const open: { end: number; children: DocumentSymbol[] }[] = [];
  for (const tag of tags) {
    const isInclude = tag.keyword === 'include';
    const end = isInclude ? tag.end : endOf.get(tag);
    if (end === undefined) {
      continue;
    }
    while (open.length > 0 && open[open.length - 1].end <= tag.start) {
      open.pop();
    }
    const children: DocumentSymbol[] = [];
    (open[open.length - 1]?.children ?? root).push({
      name: nameOf(tag),
      kind: isInclude ? SymbolKind.File : KINDS[tag.keyword] ?? SymbolKind.Event,
      range: { start: document.positionAt(tag.start), end: document.positionAt(end) },
      selectionRange: { start: document.positionAt(tag.start), end: document.positionAt(tag.end) },
      children,
    });
    if (!isInclude) {
      open.push({ end, children });
    }
  }
  return root;
}

const KINDS: Partial<Record<string, SymbolKind>> = {
  if: SymbolKind.Boolean,
  loop: SymbolKind.Array,
  control: SymbolKind.Array,
  with: SymbolKind.Object,
};

function nameOf({ keyword, args }: SsTag): string {
  const text = args.replace(/\s+/g, ' ').trim();
  // The arguments an include is given are detail, not its name.
  const shown = keyword === 'include' ? text.split(' ')[0] : text;
  return `${keyword} ${shown}`.trim();
}

export function getWorkspaceSymbols(query: string, templates: TemplateIndex): WorkspaceSymbol[] {
  const wanted = query.toLowerCase().replace(/\\/g, '/').replace(/\s+/g, '');
  return [...templates.all()]
    .filter((t) => isSubsequence(wanted, t.name.toLowerCase()))
    .slice(0, MAX_WORKSPACE_SYMBOLS)
    .map((t) => ({
      name: t.name,
      kind: SymbolKind.File,
      containerName: t.type === 'main' ? 'Template' : t.type === 'Layout' ? 'Layout' : 'Include',
      location: {
        uri: URI.file(t.filePath).toString(),
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      },
    }));
}

/** VS Code filters again, and expects letters in order but not adjacent. */
function isSubsequence(wanted: string, name: string): boolean {
  let at = 0;
  for (const c of wanted) {
    at = name.indexOf(c, at) + 1;
    if (at === 0) {
      return false;
    }
  }
  return true;
}
