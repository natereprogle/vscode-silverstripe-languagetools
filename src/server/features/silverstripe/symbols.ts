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

/** The most templates to return for one search. */
const MAX_WORKSPACE_SYMBOLS = 200;

/**
 * Blocks and includes as a tree.  `open` holds the blocks around the current tag, so each
 * symbol is added to the innermost.
 *
 * @param {TextDocument} document - The template.
 * @returns {DocumentSymbol[]} The outermost blocks and includes, with the others as their
 *   children.
 */
export function getDocumentSymbols(document: TextDocument): DocumentSymbol[] {
  const source = document.getText();
  const tags = scanTags(source);
  const { pairs, unclosed } = matchBlocks(source, tags);
  // Where each block ends.  An unclosed block covers only its own tag.
  const endOf = new Map<SsTag, number>([
    ...pairs.map((p): [SsTag, number] => [p.open, p.close.end]),
    ...unclosed.map((t): [SsTag, number] => [t, t.end]),
  ]);

  const root: DocumentSymbol[] = [];
  const open: { end: number; children: DocumentSymbol[] }[] = [];
  for (const tag of tags) {
    // Tags that are neither an include nor the start of a block are left out.
    const isInclude = tag.keyword === 'include';
    const end = isInclude ? tag.end : endOf.get(tag);
    if (end === undefined) {
      continue;
    }
    // Leave the blocks that ended before this tag.
    while (open.length > 0 && open[open.length - 1].end <= tag.start) {
      open.pop();
    }
    // The symbol shares this array with `open`, so later tags are added to it.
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

/** Chosen for their icons, as there are no symbol kinds for template tags. */
const KINDS: Partial<Record<string, SymbolKind>> = {
  if: SymbolKind.Boolean,
  loop: SymbolKind.Array,
  control: SymbolKind.Array,
  with: SymbolKind.Object,
};

/**
 * The text shown for a tag, such as `loop $Posts` or `include App/Card`.
 *
 * @param {SsTag} tag - The tag.
 * @returns {string} The text, on one line.
 */
function nameOf({ keyword, args }: SsTag): string {
  const text = args.replace(/\s+/g, ' ').trim();
  // The arguments an include is given are detail, not its name.
  const shown = keyword === 'include' ? text.split(' ')[0] : text;
  return `${keyword} ${shown}`.trim();
}

/**
 * Templates whose name matches the query, up to a limit.
 *
 * @param {string} query - What the user typed.  Letters may be left out, and `\` counts
 *   as `/`.
 * @param {TemplateIndex} templates - The project's templates.
 * @returns {WorkspaceSymbol[]} The templates that match.
 */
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

/**
 * VS Code filters again, and expects letters in order but not adjacent.
 *
 * @param {string} wanted - The letters to find, in lower case.
 * @param {string} name - The name to search, in lower case.
 * @returns {boolean} True when all of them are in the name, in that order.
 */
function isSubsequence(wanted: string, name: string): boolean {
  let at = 0;
  for (const c of wanted) {
    // Continue after the letter found.  `indexOf` gives -1 when it is missing, which
    // makes this 0.
    at = name.indexOf(c, at) + 1;
    if (at === 0) {
      return false;
    }
  }
  return true;
}
