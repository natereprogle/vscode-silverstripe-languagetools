/**
 * htmlCommentRule.ts  —  SS_H001
 *
 * Hints when an HTML comment (`<!-- … -->`) is used in a SilverStripe
 * template instead of a SilverStripe template comment (`<%-- … --%>`).
 *
 * HTML comments are passed through to the browser as-is and are visible to
 * end users; SilverStripe comments are stripped during template rendering
 * and never appear in the HTTP response.
 */

import {
  Diagnostic,
} from 'vscode-languageserver/node';
import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { isIgnored, emptyIgnoreMap, type IgnoreMap } from './ignoreDirectives';
import { lineAtOffset } from '../../../util/offset';
import type { DiagnosticRule } from './types';

/** Diagnostic code of this rule. */
export const CODE_HTML_COMMENT = 'SS_H001';

/** An HTML comment.  Group 1 is the text between its markers. */
const HTML_COMMENT_RE = /<!--([\s\S]*?)-->/g;

/** An HTML comment to report. */
export interface HtmlCommentIssue {
  /** The text between `<!--` and `-->`. */
  content: string;
  /** Line it starts on, counted from 0. */
  line: number;
  /** Where it starts in the template. */
  offset: number;
  /** Its length, markers included. */
  length: number;
}

/**
 * Finds the HTML comments in a template.
 *
 * @param {string} source - Text of the template.
 * @param {IgnoreMap} ignoreMap - Lines on which nothing should be reported.
 * @returns {HtmlCommentIssue[]} The comments, in document order.
 */
export function detectHtmlComments(
  source: string,
  ignoreMap?: IgnoreMap
): HtmlCommentIssue[] {
  const map = ignoreMap ?? emptyIgnoreMap();
  if (map.fileIgnore) {
    return [];
  }

  // Mask SilverStripe template comments first so nested `<!--` inside them
  // is never flagged.  Use space-replacement so offsets stay valid.
  const masked = source.replace(/<%--[\s\S]*?--%>/g, (m) => ' '.repeat(m.length));

  const issues: HtmlCommentIssue[] = [];
  // The regex is shared and remembers its position, so start from the beginning.
  HTML_COMMENT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = HTML_COMMENT_RE.exec(masked)) !== null) {
    // Skip comments on a line where hints are turned off.
    const line = lineAtOffset(source, match.index);
    if (isIgnored(line, map)) {
      continue;
    }
    issues.push({
      content: match[1],
      line,
      offset: match.index,
      length: match[0].length,
    });
  }

  return issues;
}

export const htmlCommentRule: DiagnosticRule = {
  code: CODE_HTML_COMMENT,
  setting: 'htmlComments',
  defaultLevel: 'hint',
  /**
   * Reports every HTML comment.
   *
   * @param {RuleCollectContext} context - The document and where to put the results.
   * @returns {void} Nothing; hints are pushed to `out`.
   */
  collect({ source, document, ignoreMap, out }) {
    const issues = detectHtmlComments(source, ignoreMap);

    for (const issue of issues) {
      const start = document.positionAt(issue.offset);
      const end = document.positionAt(issue.offset + issue.length);
      const diag: Diagnostic = {
        range: { start, end },
        message:
          "Prefer SilverStripe template comments (`<%-- … --%>`) over HTML comments (`<!-- … -->`). HTML comments are included in the page's rendered output and are visible to end users; SilverStripe template comments are stripped before the response is sent.",
        code: CODE_HTML_COMMENT,
        source: DIAGNOSTIC_SOURCE,
      };
      out.push(diag);
    }
  },
};
