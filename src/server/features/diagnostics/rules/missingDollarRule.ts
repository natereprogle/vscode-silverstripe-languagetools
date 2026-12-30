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

/** Diagnostic code of this rule. */
export const CODE_MISSING_DOLLAR = 'SS_W001';

/** A variable in a tag that is written without its `$`. */
export interface BareVariableIssue {
  name: string;
  /** Line it is on, counted from 0. */
  line: number;
  /** Where the name starts, which is where the `$` belongs. */
  offset: number;
}

/**
 * Finds the variables without a `$` in every tag.
 *
 * @param {string} source - Text of the template.
 * @param {(offset: number) => number} lineAt - Gives the line of an offset, counted from
 *   0.
 * @param {IgnoreMap} ignoreMap - Lines on which nothing should be reported.
 * @returns {BareVariableIssue[]} The variables, in document order.
 */
function detectBareVariablesCore(
  source: string,
  lineAt: (offset: number) => number,
  ignoreMap: IgnoreMap
): BareVariableIssue[] {
  const issues: BareVariableIssue[] = [];
  // `bareNames` knows which words in a tag are variables and which are keywords.
  for (const { name, offset } of scanTags(source).flatMap(bareNames)) {
    const line = lineAt(offset);
    if (!isIgnored(line, ignoreMap)) {
      issues.push({ name, line, offset });
    }
  }

  return issues;
}

/**
 * Finds the variables without a `$`, for callers that only have the text.
 *
 * @param {string} source - Text of the template.
 * @param {IgnoreMap} ignoreMap - Lines on which nothing should be reported.
 * @returns {BareVariableIssue[]} The variables, in document order.
 */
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
  /**
   * Reports every variable that is missing its `$`.
   *
   * @param {RuleCollectContext} context - The document and where to put the results.
   * @returns {void} Nothing; warnings are pushed to `out`.
   */
  collect({ source, document, ignoreMap, out }) {
    // The document already knows its line starts, so let it work out the lines.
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
