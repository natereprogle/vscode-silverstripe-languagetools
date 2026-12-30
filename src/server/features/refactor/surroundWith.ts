/**
 * surroundWith.ts
 *
 * "Surround with <% if %>" and the like.  The client inserts the result as a
 * snippet, so the condition is selected and ready to type over.
 */

import type { CodeAction, Range } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { SURROUND_COMMAND } from '../../../shared/protocol';
import { matchBlocks, scanTags } from '../../util/ssTags';
import { scanHtml } from '../formatter/htmlTokens';
import { balancedRange } from './extractInclude';

/** VS Code lists these under "Surround With". */
export const SURROUND_KIND = 'refactor.surround';

const BLOCKS = [
  { keyword: 'if', placeholder: 'Condition' },
  { keyword: 'loop', placeholder: 'Items' },
  { keyword: 'with', placeholder: 'Value' },
  { keyword: 'cached', placeholder: 'CacheKey' },
];

export function getSurroundActions(document: TextDocument, range: Range): CodeAction[] {
  const source = document.getText();
  const selection = balancedRange(source, document.offsetAt(range.start), document.offsetAt(range.end), true);
  if (!selection) {
    return [];
  }
  const target = { start: document.positionAt(selection.start), end: document.positionAt(selection.end) };
  return BLOCKS.filter(({ keyword }) => canNest(source, selection, keyword)).map(({ keyword, placeholder }) => ({
    title: `Surround with <% ${keyword} %>`,
    kind: SURROUND_KIND,
    command: {
      title: 'Surround',
      command: SURROUND_COMMAND,
      arguments: [document.uri, target, surround(source, selection, keyword, placeholder)],
    },
  }));
}

/**
 * The snippet, cut wherever one level of indentation goes, because only the
 * editor knows how wide that is.
 */
export function surround(
  source: string,
  { start, end }: { start: number; end: number },
  keyword: string,
  placeholder: string
): string[] {
  const open = `<% ${keyword} \${1:\\$${placeholder}} %>`;
  const close = `<% end_${keyword} %>$0`;
  const selected = source.slice(start, end);
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const indent = source.slice(lineStart, start);
  // Whitespace counts here, so lines inside are not moved.
  const fixed = [
    ...scanHtml(source).filter((t) => t.kind === 'raw' && (t.name === 'pre' || t.name === 'textarea')),
    ...[...source.matchAll(/`[^`]*`/g)].map((m) => ({ start: m.index, end: m.index + m[0].length })),
  ];
  const isFixed = (offset: number): boolean => fixed.some((f) => offset > f.start && offset <= f.end);
  const hasOwnLines = !indent.trim() && !source.slice(end).split('\n', 1)[0].trim() && !isFixed(start);
  if (!hasOwnLines) {
    return [open + escapeSnippet(selected) + close];
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const parts = [open + eol + indent, ''];
  let offset = start;
  for (const line of selected.split('\n')) {
    if (offset > start) {
      parts[parts.length - 1] += '\n';
      if (line.trim() && !isFixed(offset)) {
        parts.push('');
      }
    }
    parts[parts.length - 1] += escapeSnippet(line);
    offset += line.length + 1;
  }
  parts[parts.length - 1] += eol + indent + close;
  return parts;
}

/** SilverStripe rejects a cache block in a `loop` or `with` that is itself cached. */
function canNest(source: string, { start, end }: { start: number; end: number }, keyword: string): boolean {
  const { pairs } = matchBlocks(source, scanTags(source));
  const around = (from: number, to: number): string[] =>
    pairs
      .filter((p) => p.open.end <= from && p.close.start >= to)
      .sort((a, b) => a.open.start - b.open.start)
      .map((p) => p.open.keyword);
  const outer = around(start, end);
  const chains = pairs
    .filter((p) => p.open.start >= start && p.close.end <= end)
    .map((p) => [...outer, keyword, ...around(p.open.start, p.close.end).slice(outer.length), p.open.keyword]);
  return [[...outer, keyword], ...chains].every(
    (chain) => !/\b(?:cached|cacheblock) (?:.* )?(?:loop|with|control) (?:.* )?(?:uncached|cached|cacheblock)\b/.test(chain.join(' '))
  );
}

function escapeSnippet(text: string): string {
  return text.replace(/[\\$}]/g, '\\$&');
}
