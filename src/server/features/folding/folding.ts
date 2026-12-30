/**
 * folding.ts
 *
 * What can be collapsed in a template: SilverStripe blocks, HTML elements,
 * brackets in scripts and styles, and comments.
 *
 * A fold stops on the line before its closer, so `<% end_if %>` stays visible.
 * Folding markers in `language-configuration.json` can't do that: VS Code hides
 * the end marker, and also prints every start marker as a heading in the minimap.
 */

import { FoldingRangeKind, type FoldingRange } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { scanCode } from '../../util/codeTokens';
import { blockNames, blockRole, matchBlocks, scanTags } from '../../util/ssTags';
import { foldHtml } from '../embedded/htmlMode';
import { buildVirtualDocument } from '../embedded/modeService';

/** Opening brackets and the bracket that closes each. */
const CLOSERS: Record<string, string> = { '{': '}', '[': ']', '(': ')' };
/**
 * A last line holding nothing before its closer stays visible.
 *
 * Matches the end of a comment (`--%>`, `-->` or that of a script comment) or of a tag
 * (`%>`).
 */
const ONLY_CLOSER = /^\s*(?:--%>|%>|-->|\*\/)/;

/**
 * Finds everything in a template that can be collapsed.
 *
 * @param {TextDocument} document - The template.
 * @returns {FoldingRange[]} One fold at most for each line, in document order.
 */
export function getFoldingRanges(document: TextDocument): FoldingRange[] {
  const source = document.getText();
  const lines = source.split(/\r\n|\r|\n/);
  // Folds found so far, by the line they start on.
  const byStart = new Map<number, FoldingRange>();

  /**
   * Records a fold, unless it covers a single line or a larger one starts there.
   *
   * @param {number} startLine - The line that stays visible.
   * @param {number} endLine - The last line that is hidden.
   * @param {string} kind - A `FoldingRangeKind`, such as a comment, when it has one.
   * @returns {void} Nothing; `byStart` is updated.
   */
  const add = (startLine: number, endLine: number, kind?: string): void => {
    // VS Code allows one fold per line, so keep the largest.
    if (endLine > startLine && endLine > (byStart.get(startLine)?.endLine ?? -1)) {
      byStart.set(startLine, { startLine, endLine, ...(kind && { kind }) });
    }
  };
  /**
   * Line of an offset in the template.
   *
   * @param {number} offset - Offset in `source`.
   * @returns {number} The line, counted from 0.
   */
  const lineAt = (offset: number): number => document.positionAt(offset).line;
  /**
   * Folds something with no separate closing tag, such as a comment.
   *
   * @param {number} startLine - The line it starts on.
   * @param {number} endLine - The line it ends on.
   * @param {string} kind - A `FoldingRangeKind`, when it has one.
   * @returns {void} Nothing; `byStart` is updated through `add`.
   */
  const addWhole = (startLine: number, endLine: number, kind?: string): void =>
    add(startLine, ONLY_CLOSER.test(lines[endLine]) ? endLine - 1 : endLine, kind);

  // 1. SilverStripe blocks.  Each branch of an `<% if %>` folds by itself, so a fold ends
  // at `<% else %>` as well as at `<% end_if %>`.
  const tags = scanTags(source);
  const names = blockNames(tags);
  const closerOf = new Map(matchBlocks(source, tags).pairs.map(({ open, close }) => [open, close]));
  /** Start of the current branch of each open block, and the tag that ends it. */
  const open: { start: number; close: unknown }[] = [];
  for (const tag of tags) {
    const role = blockRole(tag.keyword, names);
    const current = open[open.length - 1];
    // Blocks that are never closed have nowhere to stop, so they don't fold.
    if (role === 'open' && closerOf.has(tag)) {
      open.push({ start: tag.start, close: closerOf.get(tag) });
    } else if (role === 'middle' && current) {
      add(lineAt(current.start), lineAt(tag.start) - 1);
      // The next branch starts at this `<% else %>`.
      current.start = tag.start;
    } else if (role === 'close' && current?.close === tag) {
      add(lineAt(current.start), lineAt(tag.start) - 1);
      open.pop();
    } else if (role === 'none') {
      // A tag without a block, such as an `<% include %>` written over several lines.
      addWhole(lineAt(tag.start), lineAt(tag.end));
    }
  }

  // 2. Template comments, which `scanTags` leaves out.
  for (const comment of source.matchAll(/<%--[\s\S]*?--%>/g)) {
    addWhole(lineAt(comment.index), lineAt(comment.index + comment[0].length), FoldingRangeKind.Comment);
  }

  // 3. HTML elements and comments.  Elements already end before their closing tag;
  // comments may need their last line kept.
  for (const { startLine, endLine, kind } of foldHtml(buildVirtualDocument(document, 'html'))) {
    (kind === FoldingRangeKind.Comment ? addWhole : add)(startLine, endLine, kind);
  }

  // 4. Comments and brackets in scripts and styles.
  for (const mode of ['javascript', 'css'] as const) {
    const code = buildVirtualDocument(document, mode);
    const text = code.getText();
    /**
     * Line of an offset in the script or style document.
     *
     * @param {number} offset - Offset in `text`.
     * @returns {number} The line, which is the same in the template.
     */
    const codeLine = (offset: number): number => code.positionAt(offset).line;
    const { literals, comments } = scanCode(text, { start: 0, end: text.length }, mode === 'javascript');
    for (const { start, end } of comments) {
      addWhole(codeLine(start), codeLine(end), FoldingRangeKind.Comment);
    }
    // Brackets in strings and comments are not code.  Both lists are in order, so `next`
    // only ever moves forward.
    const skipped = [...literals, ...comments].sort((a, b) => a.start - b.start);
    let next = 0;
    // Brackets still open, innermost last.
    const brackets: { closer: string; line: number }[] = [];
    for (const { 0: bracket, index } of text.matchAll(/[{}[\]()]/g)) {
      // Leave behind the strings and comments that end before this bracket.
      while (next < skipped.length && skipped[next].end <= index) {
        next += 1;
      }
      // Inside the next one, so it is only text.
      if (next < skipped.length && skipped[next].start <= index) {
        continue;
      }
      if (bracket in CLOSERS) {
        brackets.push({ closer: CLOSERS[bracket], line: codeLine(index) });
        continue;
      }
      // Pair with the nearest opener of the same kind.  Any opened after it were never
      // closed, and are dropped with it.
      const i = brackets.map(({ closer }) => closer).lastIndexOf(bracket);
      if (i !== -1) {
        add(brackets[i].line, codeLine(index) - 1);
        brackets.length = i;
      }
    }
  }

  return [...byStart.values()].sort((a, b) => a.startLine - b.startLine);
}
