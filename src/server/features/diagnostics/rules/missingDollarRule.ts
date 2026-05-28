/**
 * missingDollarRule.ts  —  SS_W001
 *
 * Warns when a variable expression inside a SilverStripe block tag is used
 * without the required `$` prefix (e.g. `<% if Foo %>` instead of
 * `<% if $Foo %>`).
 */

import {
  Diagnostic,
  DiagnosticSeverity,
} from 'vscode-languageserver/node';
import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { isIgnored, emptyIgnoreMap, type IgnoreMap } from './ignoreDirectives';
import { maskCommentsPreservingOffsets } from './commentMasking';
import { lineAtOffset } from '../../../util/offset';
import type { DiagnosticRule } from './types';

export const CODE_MISSING_DOLLAR = 'SS_W001';

/**
 * Matches a variable expression inside a block tag that is missing `$`.
 * Group 1 captures the bare identifier name.
 */
const BARE_VARIABLE_RE =
  /<%-?\s*(?:(?:if|else_if)\s+(?:not\s+)?|(?:loop|with|cached|uncached)\s+)(?!not\b)(?!\$)([A-Za-z_]\w*)/g;

export interface BareVariableIssue {
  name: string;
  line: number;
  offset: number;
}

function detectBareVariablesCore(
  source: string,
  lineAt: (offset: number) => number,
  ignoreMap: IgnoreMap
): BareVariableIssue[] {
  const scanSource = maskCommentsPreservingOffsets(source);
  const issues: BareVariableIssue[] = [];
  BARE_VARIABLE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = BARE_VARIABLE_RE.exec(scanSource)) !== null) {
    const varOffset = match.index + match[0].length - match[1].length;
    const line = lineAt(varOffset);
    if (isIgnored(line, ignoreMap)) {
      continue;
    }
    issues.push({ name: match[1], line, offset: varOffset });
  }

  return issues;
}

export function detectBareVariables(
  source: string,
  ignoreMap?: IgnoreMap
): BareVariableIssue[] {
  const map = ignoreMap ?? emptyIgnoreMap();
  return detectBareVariablesCore(source, (offset) => lineAtOffset(source, offset), map);
}

export const missingDollarRule: DiagnosticRule = {
  code: CODE_MISSING_DOLLAR,
  collect({ source, document, ignoreMap, out }) {
    const issues = detectBareVariablesCore(
      source,
      (offset) => document.positionAt(offset).line,
      ignoreMap
    );

    for (const issue of issues) {
      const start = document.positionAt(issue.offset);
      const end = document.positionAt(issue.offset + issue.name.length);
      const diag: Diagnostic = {
        range: { start, end },
        message: `Variable "${issue.name}" is missing a "$" prefix inside a block tag. This is legacy functionality and can result in unexpected behavior. Did you mean "$${issue.name}"?`,
        severity: DiagnosticSeverity.Warning,
        code: CODE_MISSING_DOLLAR,
        source: DIAGNOSTIC_SOURCE,
      };
      out.push(diag);
    }
  },
};
