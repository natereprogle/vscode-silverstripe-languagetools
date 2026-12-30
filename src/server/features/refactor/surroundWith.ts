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

/** The blocks on offer, each with the variable name that is selected first. */
const BLOCKS = [
  { keyword: 'if', placeholder: 'Condition' },
  { keyword: 'loop', placeholder: 'Items' },
  { keyword: 'with', placeholder: 'Value' },
  { keyword: 'cached', placeholder: 'CacheKey' },
];

/**
 * The "Surround with" actions for a selection.
 *
 * @param {TextDocument} document - The template.
 * @param {Range} range - The selection.
 * @returns {CodeAction[]} One action for each block that is allowed there, or none when
 *   the selection cuts through something.
 */
export function getSurroundActions(document: TextDocument, range: Range): CodeAction[] {
  const source = document.getText();
  // Part of an attribute will do too, as in `class="<% if $A %>b<% end_if %>"`.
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
 *
 * @param {string} source - Text of the template.
 * @param {{ start: number; end: number }} selection - The range to surround.
 * @param {string} keyword - The block, e.g. `if`.
 * @param {string} placeholder - Variable name to start with, without `$`.
 * @returns {string[]} The parts of the snippet.  A single part means that nothing is
 *   indented.
 */
export function surround(
  source: string,
  { start, end }: { start: number; end: number },
  keyword: string,
  placeholder: string
): string[] {
  // `${1:…}` is selected first, and `$0` is where the cursor ends up.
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
  /**
   * Whether an offset is in text that must not be moved.
   *
   * @param {number} offset - The offset.
   * @returns {boolean} True in a `<pre>`, `<textarea>` or template literal.
   */
  const isFixed = (offset: number): boolean => fixed.some((f) => offset > f.start && offset <= f.end);
  // The tags get lines of their own only if the selection has them too.
  const hasOwnLines = !indent.trim() && !source.slice(end).split('\n', 1)[0].trim() && !isFixed(start);
  if (!hasOwnLines) {
    return [open + escapeSnippet(selected) + close];
  }

  // Start a new part before each line to indent.  The client joins the parts with one
  // level of indentation.
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const parts = [open + eol + indent, ''];
  let offset = start;
  for (const line of selected.split('\n')) {
    if (offset > start) {
      parts[parts.length - 1] += '\n';
      // Empty lines and fixed text get no indentation.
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

/**
 * SilverStripe rejects a cache block in a `loop` or `with` that is itself cached.
 *
 * @param {string} source - Text of the template.
 * @param {{ start: number; end: number }} selection - The range to surround.
 * @param {string} keyword - The block to put around it.
 * @returns {boolean} False when the result would have such a cache block.
 */
function canNest(source: string, { start, end }: { start: number; end: number }, keyword: string): boolean {
  const { pairs } = matchBlocks(source, scanTags(source));
  /**
   * The blocks around a range.
   *
   * @param {number} from - Offset where the range starts.
   * @param {number} to - Offset where it ends.
   * @returns {string[]} Their keywords, outermost first.
   */
  const around = (from: number, to: number): string[] =>
    pairs
      .filter((p) => p.open.end <= from && p.close.start >= to)
      .sort((a, b) => a.open.start - b.open.start)
      .map((p) => p.open.keyword);
  // List every path of nested blocks that the new block would be part of, e.g. `cached
  // loop cached`.
  const outer = around(start, end);
  const chains = pairs
    .filter((p) => p.open.start >= start && p.close.end <= end)
    .map((p) => [...outer, keyword, ...around(p.open.start, p.close.end).slice(outer.length), p.open.keyword]);
  return [[...outer, keyword], ...chains].every(
    // A cache block, then a `loop` or `with` inside it, then a cache block inside that.
    (chain) => !/\b(?:cached|cacheblock) (?:.* )?(?:loop|with|control) (?:.* )?(?:uncached|cached|cacheblock)\b/.test(chain.join(' '))
  );
}

/**
 * Escapes the characters with a special meaning in a snippet: `\`, `$` and `}`.
 *
 * @param {string} text - The text to insert as it is.
 * @returns {string} The escaped text.
 */
function escapeSnippet(text: string): string {
  return text.replace(/[\\$}]/g, '\\$&');
}
