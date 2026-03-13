/**
 * unclosedBlockRule.ts  —  SS_E001
 *
 * Detects SilverStripe block tags (`<% if %>`, `<% loop %>`, `<% with %>`,
 * `<% cached %>`, `<% uncached %>`) that are never closed by a matching
 * `<% end_* %>` tag, as well as orphan close tags that have no corresponding
 * open tag.
 *
 * **Algorithm:**
 * A stack-based linear scan processes all block-relevant tags in document
 * order.  Close tags use *column-position* matching in addition to keyword
 * matching: a `<% end_if %>` at column C preferentially closes the nearest
 * open `<% if %>` whose column is ≤ C, so that inner unclosed blocks are
 * reported individually rather than silently swallowed by an outer close tag.
 * A column-agnostic fallback is used when no strictly-indented match exists,
 * keeping the rule tolerant of poorly-indented templates.
 */

import * as vscode from 'vscode';
import { isIgnored, type IgnoreMap } from './ignoreDirectives';
import { maskCommentsPreservingOffsets } from './commentMasking';
import { DIAGNOSTIC_SOURCE, type DiagnosticRule } from './types';

/** Diagnostic code emitted by this rule. */
export const CODE_UNCLOSED_BLOCK = 'SS_E001';

/**
 * Matches every block-relevant tag in one pass:
 * - Group 1: block-opening keyword (`if`, `else_if`, `loop`, `with`, `cached`, `uncached`)
 * - Group 2: close-keyword suffix from `end_*` tags (`if`, `loop`, `with`, `cached`)
 * - Group 3: bare `else` keyword (skipped during stack processing)
 */
const ALL_BLOCK_TAG_RE =
  /<%\s*(?:(if|else_if|loop|with|cached|uncached)\b|end_(if|loop|with|cached)\b|(else)\s*%>)/g;

/**
 * Maps each opening keyword to the keyword expected on the corresponding
 * closing tag.  For example, both `if` and `else_if` are closed by `end_if`,
 * and `uncached` is closed by `end_cached`.
 */
const CLOSE_KEYWORD: Readonly<Record<string, string>> = {
  if: 'if',
  // eslint-disable-next-line @typescript-eslint/naming-convention
  else_if: 'if',
  loop: 'loop',
  with: 'with',
  cached: 'cached',
  uncached: 'cached',
};

/**
 * A single unclosed-block or orphan-close finding produced by
 * {@link detectUnclosedBlocks}.  Independent of VS Code types so it can
 * be used in unit tests without a running extension host.
 */
export interface BlockIssue {
  /** The block keyword at fault (e.g. `'if'`, `'loop'`). */
  keyword: string;
  /** 0-based line number of the offending tag in the source. */
  line: number;
  /**
   * `true`  — orphan close tag: `<% end_* %>` with no matching open tag.
   * `false` — unclosed open tag: `<% if/loop/... %>` with no matching `<% end_* %>`.
   */
  isOrphan: boolean;
}

/**
 * Compute the 0-based line number for a given character offset in `source`.
 *
 * @param source - The full document text.
 * @param offset - The 0-based character offset to resolve.
 * @returns The 0-based line number that contains `offset`.
 */
function lineAtOffset(source: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset; i++) {
    if (source[i] === '\n') { line++; }
  }
  return line;
}

/**
 * Compute the 0-based column (characters from the start of the line) for a
 * given character offset in `source`.
 *
 * @param source - The full document text.
 * @param offset - The 0-based character offset to resolve.
 * @returns The 0-based column of `offset` within its line.
 */
function columnAtOffset(source: string, offset: number): number {
  let pos = offset - 1;
  while (pos >= 0 && source[pos] !== '\n') { pos--; }
  return offset - (pos + 1);
}

/**
 * Internal core that performs the stack-based block-balance check.
 * Accepts an abstract `lineAt` resolver so VS Code and pure-source
 * callers can share the same logic.
 *
 * @param source    - The full document text.
 * @param lineAt    - Resolver that maps a character offset to a 0-based line number.
 * @param ignoreMap - Pre-built suppression state for the current document.
 * @returns Array of {@link BlockIssue} findings (may be empty).
 */
function detectUnclosedBlocksCore(
  source: string,
  lineAt: (offset: number) => number,
  ignoreMap: IgnoreMap
): BlockIssue[] {
  const scanSource = maskCommentsPreservingOffsets(source);
  const issues: BlockIssue[] = [];
  const stack: { keyword: string; line: number; column: number }[] = [];

  ALL_BLOCK_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ALL_BLOCK_TAG_RE.exec(scanSource)) !== null) {
    const openKw = m[1];
    const closeKw = m[2];
    const elseKw = m[3];

    const line = lineAt(m.index);

    if (elseKw) { continue; }

    if (openKw && openKw !== 'else_if') {
      stack.push({
        keyword: CLOSE_KEYWORD[openKw] ?? openKw,
        line,
        column: columnAtOffset(scanSource, m.index),
      });
    } else if (closeKw) {
      const closeColumn = columnAtOffset(scanSource, m.index);

      let foundIdx = -1;
      let fallbackIdx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].keyword === closeKw) {
          if (fallbackIdx === -1) { fallbackIdx = i; }
          if (stack[i].column <= closeColumn) {
            foundIdx = i;
            break;
          }
        }
      }

      const matchIdx = foundIdx !== -1 ? foundIdx : fallbackIdx;

      if (matchIdx === -1) {
        if (!isIgnored(line, ignoreMap)) {
          issues.push({ keyword: closeKw, line, isOrphan: true });
        }
      } else {
        for (let j = matchIdx + 1; j < stack.length; j++) {
          if (!isIgnored(stack[j].line, ignoreMap)) {
            issues.push({ keyword: stack[j].keyword, line: stack[j].line, isOrphan: false });
          }
        }
        stack.splice(matchIdx);
      }
    }
  }

  for (const entry of stack) {
    if (!isIgnored(entry.line, ignoreMap)) {
      issues.push({ keyword: entry.keyword, line: entry.line, isOrphan: false });
    }
  }

  return issues;
}

/**
 * Detect unclosed block tags in a template source string without VS Code.
 *
 * This is the pure public wrapper around the internal core, intended for
 * unit tests and any non-VS Code consumers.
 *
 * @param source    - The full template source text.
 * @param ignoreMap - Optional pre-built suppression map.  An empty map is
 *   used when omitted (no lines suppressed).
 * @returns Array of {@link BlockIssue} findings (empty when the source is
 *   fully balanced).
 */
export function detectUnclosedBlocks(
  source: string,
  ignoreMap?: IgnoreMap
): BlockIssue[] {
  const map = ignoreMap ?? { fileIgnore: false, nextLineIgnores: new Set<number>(), disableRanges: [] as [number, number][] };
  return detectUnclosedBlocksCore(source, (offset) => lineAtOffset(source, offset), map);
}

/**
 * {@link DiagnosticRule} implementation for SS_E001 (unclosed block tags).
 *
 * Runs {@link detectUnclosedBlocksCore} against the document, then resolves
 * each finding to a precise VS Code {@link vscode.Range} covering the
 * offending `<% ... %>` tag and pushes a {@link vscode.Diagnostic} into
 * `context.out`.
 */
export const unclosedBlockRule: DiagnosticRule = {
  code: CODE_UNCLOSED_BLOCK,
  collect({ source, document, ignoreMap, out }) {
    const issues = detectUnclosedBlocksCore(
      source,
      (offset) => document.positionAt(offset).line,
      ignoreMap
    );

    for (const issue of issues) {
      const tagRe = issue.isOrphan
        ? new RegExp(`<%[ \\t]*end_${issue.keyword}\\b`)
        : new RegExp(`<%[ \\t]*${issue.keyword}\\b`);

      let tagOffset = 0;
      let scanLine = 0;
      let found = false;
      for (let i = 0; i < source.length; i++) {
        if (scanLine === issue.line) {
          const sub = source.slice(i);
          const rm = tagRe.exec(sub);
          if (rm) {
            tagOffset = i + rm.index;
            found = true;
          }
          break;
        }
        if (source[i] === '\n') { scanLine++; }
      }
      if (!found) { continue; }

      const start = document.positionAt(tagOffset);
      const tagCloseIdx = source.indexOf('%>', tagOffset);
      const endOffset = tagCloseIdx !== -1 ? tagCloseIdx + 2 : Math.min(tagOffset + 50, source.length);
      const end = document.positionAt(endOffset);
      const range = new vscode.Range(start, end);
      const msg = issue.isOrphan
        ? `Unexpected "<% end_${issue.keyword} %>" - no matching open tag found.`
        : `"<% ${issue.keyword} %>" block is never closed with "<% end_${issue.keyword} %>".`;

      const diag = new vscode.Diagnostic(range, msg, vscode.DiagnosticSeverity.Error);
      diag.code = CODE_UNCLOSED_BLOCK;
      diag.source = DIAGNOSTIC_SOURCE;
      out.push(diag);
    }
  },
};
