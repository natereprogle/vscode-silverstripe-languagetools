/**
 * unclosedBlockRule.ts  —  SS_E001
 *
 * Detects SilverStripe block tags (`<% if %>`, `<% loop %>`, `<% with %>`,
 * `<% cached %>`, `<% uncached %>`) that are never closed by a matching
 * `<% end_* %>`, and orphan close tags that have no corresponding open.
 *
 * BUG-A FIX
 * ---------
 * The original closing-tag regex was `end_(if|loop|with|cached)` — it did
 * NOT include `end_uncached`, so every `<% uncached %>...<% end_uncached %>`
 * pair was incorrectly reported as unclosed.  The closing alternation is
 * now `end_(if|loop|with|cached|uncached)`, and `<% uncached %>` is mapped
 * to the `uncached` keyword (rather than collapsing to `cached`) so the
 * diagnostic message names the right tag.
 *
 * Hardening
 * ---------
 *  - Embedded `<script>` and `<style>` content is masked alongside comments
 *    so block-tag-looking strings inside JS/CSS literals never trigger a
 *    spurious open/close.
 *  - Column-aware matching now requires the matched opener to be of the
 *    same keyword AND at an equal-or-shallower column, falling back to the
 *    nearest keyword match only when no indented candidate exists.
 *
 * Algorithm
 * ---------
 * A stack-based linear scan walks every block-relevant tag in document
 * order.  Close tags match the deepest stack entry of the same keyword
 * whose column ≤ close column; if no such entry exists, the nearest
 * keyword match wins (so badly-indented templates still produce useful
 * diagnostics).
 */

import {
  Diagnostic,
  DiagnosticSeverity,
  Range,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { isIgnored, emptyIgnoreMap, type IgnoreMap } from './ignoreDirectives';
import { maskCommentsAndEmbeddedHosts } from './commentMasking';
import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import type { DiagnosticRule } from './types';
import { columnAtOffset, lineAtOffset } from '../../../util/offset';

export const CODE_UNCLOSED_BLOCK = 'SS_E001';

/**
 * Matches every block-relevant tag in one pass:
 *   group 1 — opener keyword: `if`, `else_if`, `loop`, `with`, `cached`,
 *             `uncached`
 *   group 2 — closer suffix from `end_*`: `if`, `loop`, `with`, `cached`,
 *             `uncached`                                           (BUG A FIX)
 *   group 3 — bare `else` keyword (skipped during stack processing)
 */
const ALL_BLOCK_TAG_RE =
  /<%\s*(?:(if|else_if|loop|with|cached|uncached)\b|end_(if|loop|with|cached|uncached)\b|(else)\s*%>)/g;

/**
 * Map each opening keyword to the keyword expected on the corresponding
 * closing tag.  `else_if` collapses into the `if` chain (no extra stack
 * entry); `uncached` is now closed by `uncached` (not `cached`).
 */
const CLOSE_KEYWORD: Readonly<Record<string, string>> = {
  if: 'if',
  // eslint-disable-next-line @typescript-eslint/naming-convention
  else_if: 'if',
  loop: 'loop',
  with: 'with',
  cached: 'cached',
  uncached: 'uncached',
};

export interface BlockIssue {
  /** The block keyword at fault (e.g. `'if'`, `'loop'`, `'uncached'`). */
  keyword: string;
  /** 0-based line number of the offending tag. */
  line: number;
  /**
   * `true`  — orphan close: `<% end_* %>` with no matching open tag.
   * `false` — unclosed open: `<% if/loop/... %>` with no matching `<% end_* %>`.
   */
  isOrphan: boolean;
}

function detectUnclosedBlocksCore(
  source: string,
  lineAt: (offset: number) => number,
  ignoreMap: IgnoreMap
): BlockIssue[] {
  // Mask comments AND `<script>`/`<style>` bodies so block-tag-looking text
  // inside JS / CSS string literals never disturbs the balance check.
  const scanSource = maskCommentsAndEmbeddedHosts(source);
  const issues: BlockIssue[] = [];
  const stack: { keyword: string; line: number; column: number }[] = [];

  ALL_BLOCK_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ALL_BLOCK_TAG_RE.exec(scanSource)) !== null) {
    const openKw = m[1];
    const closeKw = m[2];
    const elseKw = m[3];

    const line = lineAt(m.index);

    if (elseKw) {
      continue;
    }

    if (openKw && openKw !== 'else_if') {
      stack.push({
        keyword: CLOSE_KEYWORD[openKw] ?? openKw,
        line,
        column: columnAtOffset(scanSource, m.index),
      });
      continue;
    }

    if (closeKw) {
      const closeColumn = columnAtOffset(scanSource, m.index);

      let foundIdx = -1;
      let fallbackIdx = -1;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].keyword === closeKw) {
          if (fallbackIdx === -1) {
            fallbackIdx = i;
          }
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
        for (let j = matchIdx + 1; j < stack.length; j += 1) {
          if (!isIgnored(stack[j].line, ignoreMap)) {
            issues.push({
              keyword: stack[j].keyword,
              line: stack[j].line,
              isOrphan: false,
            });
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
 * Pure detection helper for unit tests and any non-LSP consumers.
 */
export function detectUnclosedBlocks(
  source: string,
  ignoreMap?: IgnoreMap
): BlockIssue[] {
  const map = ignoreMap ?? emptyIgnoreMap();
  return detectUnclosedBlocksCore(source, (offset) => lineAtOffset(source, offset), map);
}

/**
 * LSP diagnostic-rule implementation for SS_E001.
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
      const range = locateTagRange(source, document, issue);
      if (!range) {
        continue;
      }
      const msg = issue.isOrphan
        ? `Unexpected "<% end_${issue.keyword} %>" - no matching open tag found.`
        : `"<% ${issue.keyword} %>" block is never closed with "<% end_${issue.keyword} %>".`;

      const diagnostic: Diagnostic = {
        range,
        message: msg,
        severity: DiagnosticSeverity.Error,
        code: CODE_UNCLOSED_BLOCK,
        source: DIAGNOSTIC_SOURCE,
      };
      out.push(diagnostic);
    }
  },
};

/**
 * Find the range covering the offending tag on `issue.line`.  Returns
 * `undefined` when the tag has somehow disappeared (only possible during
 * highly concurrent edits while the diagnostic was being prepared).
 */
function locateTagRange(
  source: string,
  document: TextDocument,
  issue: BlockIssue
): Range | undefined {
  const tagRe = issue.isOrphan
    ? new RegExp(`<%[ \\t]*end_${issue.keyword}\\b`)
    : new RegExp(`<%[ \\t]*${issue.keyword}\\b`);

  // Find the byte offset of the issue line's start.
  let scanLine = 0;
  let lineStart = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (scanLine === issue.line) {
      break;
    }
    if (source[i] === '\n') {
      scanLine += 1;
      lineStart = i + 1;
    }
  }
  if (scanLine !== issue.line) {
    return undefined;
  }

  const sub = source.slice(lineStart);
  const rm = tagRe.exec(sub);
  if (!rm) {
    return undefined;
  }

  const tagOffset = lineStart + rm.index;
  const tagCloseIdx = source.indexOf('%>', tagOffset);
  const endOffset =
    tagCloseIdx !== -1 ? tagCloseIdx + 2 : Math.min(tagOffset + 50, source.length);

  return {
    start: document.positionAt(tagOffset),
    end: document.positionAt(endOffset),
  };
}
