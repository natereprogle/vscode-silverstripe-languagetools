/**
 * missingDollarRule.ts  —  SS_W001
 *
 * Warns when a variable expression inside a SilverStripe block tag is used
 * without the required `$` prefix (e.g. `<% if Foo %>` instead of
 * `<% if $Foo %>`).
 */

import {
  Diagnostic,
} from 'vscode-languageserver/node';
import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { isIgnored, emptyIgnoreMap, type IgnoreMap } from './ignoreDirectives';
import { lineAtOffset } from '../../../util/offset';
import { scanTags } from '../../../util/ssTags';
import { bareNames } from '../../template/bareNames';
import type { DiagnosticRule } from './types';

export const CODE_MISSING_DOLLAR = 'SS_W001';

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
  const issues: BareVariableIssue[] = [];
  for (const { name, offset } of scanTags(source).flatMap(bareNames)) {
    const line = lineAt(offset);
    if (!isIgnored(line, ignoreMap)) {
      issues.push({ name, line, offset });
    }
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
  setting: 'missingDollar',
  defaultLevel: 'warning',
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
        code: CODE_MISSING_DOLLAR,
        source: DIAGNOSTIC_SOURCE,
      };
      out.push(diag);
    }
  },
};
