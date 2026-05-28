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
  DiagnosticSeverity,
} from 'vscode-languageserver/node';
import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { isIgnored, emptyIgnoreMap, type IgnoreMap } from './ignoreDirectives';
import { lineAtOffset } from '../../../util/offset';
import type { DiagnosticRule } from './types';

export const CODE_HTML_COMMENT = 'SS_H001';

const HTML_COMMENT_RE = /<!--([\s\S]*?)-->/g;

export interface HtmlCommentIssue {
  content: string;
  line: number;
  offset: number;
  length: number;
}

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
  HTML_COMMENT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = HTML_COMMENT_RE.exec(masked)) !== null) {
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
  collect({ source, document, ignoreMap, out }) {
    const issues = detectHtmlComments(source, ignoreMap);

    for (const issue of issues) {
      const start = document.positionAt(issue.offset);
      const end = document.positionAt(issue.offset + issue.length);
      const diag: Diagnostic = {
        range: { start, end },
        message:
          "Prefer SilverStripe template comments (`<%-- … --%>`) over HTML comments (`<!-- … -->`). HTML comments are included in the page's rendered output and are visible to end users; SilverStripe template comments are stripped before the response is sent.",
        severity: DiagnosticSeverity.Hint,
        code: CODE_HTML_COMMENT,
        source: DIAGNOSTIC_SOURCE,
      };
      out.push(diag);
    }
  },
};
