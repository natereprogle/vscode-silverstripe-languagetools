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

const CLOSERS: Record<string, string> = { '{': '}', '[': ']', '(': ')' };
/** A last line holding nothing before its closer stays visible. */
const ONLY_CLOSER = /^\s*(?:--%>|%>|-->|\*\/)/;

export function getFoldingRanges(document: TextDocument): FoldingRange[] {
  const source = document.getText();
  const lines = source.split(/\r\n|\r|\n/);
  const byStart = new Map<number, FoldingRange>();

  const add = (startLine: number, endLine: number, kind?: string): void => {
    // VS Code allows one fold per line, so keep the largest.
    if (endLine > startLine && endLine > (byStart.get(startLine)?.endLine ?? -1)) {
      byStart.set(startLine, { startLine, endLine, ...(kind && { kind }) });
    }
  };
  const lineAt = (offset: number): number => document.positionAt(offset).line;
  /** Folds something with no separate closing tag, such as a comment. */
  const addWhole = (startLine: number, endLine: number, kind?: string): void =>
    add(startLine, ONLY_CLOSER.test(lines[endLine]) ? endLine - 1 : endLine, kind);

  const tags = scanTags(source);
  const names = blockNames(tags);
  const closerOf = new Map(matchBlocks(source, tags).pairs.map(({ open, close }) => [open, close]));
  /** Start of the current branch of each open block, and the tag that ends it. */
  const open: { start: number; close: unknown }[] = [];
  for (const tag of tags) {
    const role = blockRole(tag.keyword, names);
    const current = open[open.length - 1];
    if (role === 'open' && closerOf.has(tag)) {
      open.push({ start: tag.start, close: closerOf.get(tag) });
    } else if (role === 'middle' && current) {
      add(lineAt(current.start), lineAt(tag.start) - 1);
      current.start = tag.start;
    } else if (role === 'close' && current?.close === tag) {
      add(lineAt(current.start), lineAt(tag.start) - 1);
      open.pop();
    } else if (role === 'none') {
      addWhole(lineAt(tag.start), lineAt(tag.end));
    }
  }

  for (const comment of source.matchAll(/<%--[\s\S]*?--%>/g)) {
    addWhole(lineAt(comment.index), lineAt(comment.index + comment[0].length), FoldingRangeKind.Comment);
  }

  for (const { startLine, endLine, kind } of foldHtml(buildVirtualDocument(document, 'html'))) {
    (kind === FoldingRangeKind.Comment ? addWhole : add)(startLine, endLine, kind);
  }

  for (const mode of ['javascript', 'css'] as const) {
    const code = buildVirtualDocument(document, mode);
    const text = code.getText();
    const codeLine = (offset: number): number => code.positionAt(offset).line;
    const { literals, comments } = scanCode(text, { start: 0, end: text.length }, mode === 'javascript');
    for (const { start, end } of comments) {
      addWhole(codeLine(start), codeLine(end), FoldingRangeKind.Comment);
    }
    const skipped = [...literals, ...comments].sort((a, b) => a.start - b.start);
    let next = 0;
    const brackets: { closer: string; line: number }[] = [];
    for (const { 0: bracket, index } of text.matchAll(/[{}[\]()]/g)) {
      while (next < skipped.length && skipped[next].end <= index) {
        next += 1;
      }
      if (next < skipped.length && skipped[next].start <= index) {
        continue;
      }
      if (bracket in CLOSERS) {
        brackets.push({ closer: CLOSERS[bracket], line: codeLine(index) });
        continue;
      }
      const i = brackets.map(({ closer }) => closer).lastIndexOf(bracket);
      if (i !== -1) {
        add(brackets[i].line, codeLine(index) - 1);
        brackets.length = i;
      }
    }
  }

  return [...byStart.values()].sort((a, b) => a.startLine - b.startLine);
}
