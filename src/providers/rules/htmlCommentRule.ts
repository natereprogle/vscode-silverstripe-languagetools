/**
 * htmlCommentRule.ts  —  SS_H001
 *
 * Hints when an HTML comment (`<!-- … -->`) is used in a SilverStripe
 * template instead of a SilverStripe template comment (`<%-- … --%>`).
 *
 * **Why this matters:**
 * HTML comments are passed through to the browser as-is: they appear in the
 * rendered page source, are visible to users in DevTools, and can expose
 * internal notes, debugging hints, or other implementation details.  In
 * contrast, SilverStripe template comments (`<%-- … --%>`) are stripped
 * during the template rendering step and never appear in the HTTP response.
 *
 * **Detection strategy:**
 * A regex scans the raw source for `<!-- … -->` sequences (including
 * multiline ones).  Each match is reported as a `Hint` diagnostic whose
 * range covers the full comment, allowing the quick-fix provider to replace
 * the entire comment in a single workspace edit.
 *
 * **Quick fix:**
 * The companion fix in the diagnostics provider replaces `<!--` with `<%-‑`
 * and `-->` with `--%>`, preserving the inner comment text exactly.
 */

import * as vscode from 'vscode';
import { isIgnored, type IgnoreMap } from './ignoreDirectives';
import { DIAGNOSTIC_SOURCE, type DiagnosticRule } from './types';

/** Diagnostic code emitted by this rule. */
export const CODE_HTML_COMMENT = 'SS_H001';

/**
 * Matches a standard HTML comment, including multiline comments.
 * Group 1 captures the content between `<!--` and `-->`.
 *
 * The non-greedy `[\s\S]*?` prevents a single match from consuming
 * multiple adjacent comments.
 */
const HTML_COMMENT_RE = /<!--([\s\S]*?)-->/g;

// ─── Public pure types ─────────────────────────────────────────────────────────

/**
 * A single HTML-comment finding produced by {@link detectHtmlComments}.
 * Independent of VS Code types so it can be used in unit tests without a
 * running extension host.
 */
export interface HtmlCommentIssue {
  /** The inner text of the comment (between `<!--` and `-->`). */
  content: string;
  /** 0-based line number of the opening `<!--` in the source. */
  line: number;
  /** 0-based character offset of the `<` in `<!--` within the source. */
  offset: number;
  /** Total length of the comment (including delimiters). */
  length: number;
}

// ─── Pure helpers ──────────────────────────────────────────────────────────────

/**
 * Compute the 0-based line number for a given character offset in `source`.
 */
function lineAtOffset(source: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset; i++) {
    if (source[i] === '\n') { line++; }
  }
  return line;
}

/**
 * Pure detector — scans `source` for HTML comments and returns a finding for
 * each one.  SilverStripe template comments (`<%-- … --%>`) are masked first
 * so that `<!--` sequences embedded inside them are never flagged.
 *
 * No VS Code types are used here; this function is safe to call in unit tests
 * without a running extension host.
 *
 * @param source    - The full text of the `.ss` document.
 * @param ignoreMap - Pre-built suppression state for the current document.
 * @returns Array of {@link HtmlCommentIssue} findings (may be empty).
 */
export function detectHtmlComments(
  source: string,
  ignoreMap?: IgnoreMap
): HtmlCommentIssue[] {
  const map: IgnoreMap = ignoreMap ?? {
    fileIgnore: false,
    nextLineIgnores: new Set<number>(),
    disableRanges: [] as [number, number][],
  };

  if (map.fileIgnore) { return []; }

  // Mask SilverStripe template comments so nested `<!--` sequences are skipped.
  const masked = source.replace(/<%--[\s\S]*?--%>/g, (m) => ' '.repeat(m.length));

  const issues: HtmlCommentIssue[] = [];
  HTML_COMMENT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = HTML_COMMENT_RE.exec(masked)) !== null) {
    const line = lineAtOffset(source, match.index);
    if (isIgnored(line, map)) { continue; }
    issues.push({
      content: match[1],
      line,
      offset: match.index,
      length: match[0].length,
    });
  }

  return issues;
}

// ─── DiagnosticRule implementation ────────────────────────────────────────────

/**
 * {@link DiagnosticRule} implementation for SS_H001 (HTML comment hint).
 *
 * For each `<!-- … -->` comment found in the document, emits a
 * {@link vscode.DiagnosticSeverity.Hint} covering the full comment so the
 * quick-fix provider can replace it with a `<%-- … --%>` template comment.
 */
export const htmlCommentRule: DiagnosticRule = {
  code: CODE_HTML_COMMENT,

  collect({ source, document, ignoreMap, out }) {
    const issues = detectHtmlComments(source, ignoreMap);

    for (const issue of issues) {
      const startPos = document.positionAt(issue.offset);
      const endPos = document.positionAt(issue.offset + issue.length);
      const range = new vscode.Range(startPos, endPos);

      const diag = new vscode.Diagnostic(
        range,
        'Prefer SilverStripe template comments (`<%-- … --%>`) over HTML comments (`<!-- … -->`). HTML comments are included in the page\'s rendered output and are visible to end users; SilverStripe template comments are stripped before the response is sent.',
        vscode.DiagnosticSeverity.Hint
      );
      diag.code = CODE_HTML_COMMENT;
      diag.source = DIAGNOSTIC_SOURCE;
      out.push(diag);
    }
  },
};
