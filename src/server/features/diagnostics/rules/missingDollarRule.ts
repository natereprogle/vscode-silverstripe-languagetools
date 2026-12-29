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
import type { DiagnosticRule } from './types';

export const CODE_MISSING_DOLLAR = 'SS_W001';

/**
 * The first name in each `&&` / `||` part of a condition.  A bare name on the
 * right of a comparison (`$Status == Draft`) is a string in SilverStripe, so
 * adding `$` there would change the meaning.
 */
const CONDITION_RE = /(?:^|&&|\|\|)\s*(?:not\s+)?(?!(?:not|true|false|null)\b)([A-Za-z_]\w*)/gi;

/** The `if` / `unless` that make a cache block conditional are not variables. */
const FIRST_ARGUMENT_RE = /^\s*(?!(?:if|unless|true|false|null)\b)([A-Za-z_]\w*)/gi;

const ARGUMENT_PATTERNS: Partial<Record<string, RegExp>> = {
  if: CONDITION_RE,
  else_if: CONDITION_RE,
  loop: FIRST_ARGUMENT_RE,
  with: FIRST_ARGUMENT_RE,
  cached: FIRST_ARGUMENT_RE,
  uncached: FIRST_ARGUMENT_RE,
  cacheblock: FIRST_ARGUMENT_RE,
};

const QUOTED_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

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
  for (const { keyword, args, argsStart } of scanTags(source)) {
    const pattern = ARGUMENT_PATTERNS[keyword];
    if (!pattern) {
      continue;
    }
    const unquoted = args.replace(QUOTED_RE, (text) => '"'.repeat(text.length));
    for (const match of unquoted.matchAll(pattern)) {
      const offset = argsStart + match.index + match[0].length - match[1].length;
      const line = lineAt(offset);
      if (!isIgnored(line, ignoreMap)) {
        issues.push({ name: match[1], line, offset });
      }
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
