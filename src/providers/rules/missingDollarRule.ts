/**
 * missingDollarRule.ts  —  SS_W001
 *
 * Warns when a variable expression inside a SilverStripe block tag is used
 * without the required `$` prefix.
 *
 * SilverStripe templates require `<% if $Var %>`, `<% loop $Items %>`, etc.
 * Omitting the `$` (e.g. `<% if Var %>`) is a common typo that relies on
 * deprecated legacy behaviour and can produce unexpected rendering results.
 *
 * **Detection strategy:**
 * A single regex pass over the source identifies block tags whose first
 * expression does not start with `$`.  Each match is mapped to a line number
 * and character offset so the squiggly underline covers exactly the bare
 * identifier, not the whole tag.
 */

import * as vscode from 'vscode';
import { isIgnored, type IgnoreMap } from './ignoreDirectives';
import { maskCommentsPreservingOffsets } from './commentMasking';
import { DIAGNOSTIC_SOURCE, type DiagnosticRule } from './types';

/** Diagnostic code emitted by this rule. */
export const CODE_MISSING_DOLLAR = 'SS_W001';

/**
 * Matches a variable expression inside a block tag that is missing the
 * required `$` prefix.  Group 1 captures the bare identifier name.
 *
 * Matched examples:   `<% if Foo %>`    `<% if not Foo %>`    `<% loop Items %>`
 * Non-matched:        `<% if $Foo %>`   `<% if not $Foo %>`   `<% loop $Items %>`
 */
const BARE_VARIABLE_RE =
  /<%-?\s*(?:(?:if|else_if)\s+(?:not\s+)?|(?:loop|with|cached|uncached)\s+)(?!not\b)(?!\$)([A-Za-z_]\w*)/g;

/**
 * A single missing-`$` finding produced by {@link detectBareVariables}.
 * Independent of VS Code types so it can be used in unit tests without a
 * running extension host.
 */
export interface BareVariableIssue {
  /** The bare variable name without `$` (e.g. `'Title'`). */
  name: string;
  /** 0-based line number of the variable in the source. */
  line: number;
  /** 0-based character offset of the first character of `name` in the source. */
  offset: number;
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
 * Internal core that scans the source for bare-variable findings.
 * Accepts an abstract `lineAt` resolver so VS Code and pure-source
 * callers can share the same logic.
 *
 * @param source    - The full document text.
 * @param lineAt    - Resolver that maps a character offset to a 0-based line number.
 * @param ignoreMap - Pre-built suppression state for the current document.
 * @returns Array of {@link BareVariableIssue} findings (may be empty).
 */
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
    if (isIgnored(line, ignoreMap)) { continue; }
    issues.push({ name: match[1], line, offset: varOffset });
  }

  return issues;
}

/**
 * Detect bare (missing `$`) variable expressions in block tags without VS Code.
 *
 * This is the pure public wrapper around the internal core, intended for
 * unit tests and any non-VS Code consumers.
 *
 * @param source    - The full template source text.
 * @param ignoreMap - Optional pre-built suppression map.  An empty map is
 *   used when omitted (no lines suppressed).
 * @returns Array of {@link BareVariableIssue} findings (empty when every
 *   variable in a block tag is correctly prefixed with `$`).
 */
export function detectBareVariables(
  source: string,
  ignoreMap?: IgnoreMap
): BareVariableIssue[] {
  const map = ignoreMap ?? { fileIgnore: false, nextLineIgnores: new Set<number>(), disableRanges: [] as [number, number][] };
  return detectBareVariablesCore(source, (offset) => lineAtOffset(source, offset), map);
}

/**
 * {@link DiagnosticRule} implementation for SS_W001 (missing `$` prefix).
 *
 * Runs {@link detectBareVariablesCore} against the document, then resolves
 * each finding to a precise VS Code {@link vscode.Range} covering only the
 * bare identifier name and pushes a {@link vscode.Diagnostic} into
 * `context.out`.
 */
export const missingDollarRule: DiagnosticRule = {
  code: CODE_MISSING_DOLLAR,
  collect({ source, document, ignoreMap, out }) {
    const issues = detectBareVariablesCore(
      source,
      (offset) => document.positionAt(offset).line,
      ignoreMap
    );

    for (const issue of issues) {
      const range = new vscode.Range(
        document.positionAt(issue.offset),
        document.positionAt(issue.offset + issue.name.length)
      );
      const diag = new vscode.Diagnostic(
        range,
        `Variable "${issue.name}" is missing a "$" prefix inside a block tag. This is legacy functionality and can result in unexpected behavior. Did you mean "$${issue.name}"?`,
        vscode.DiagnosticSeverity.Warning
      );
      diag.code = CODE_MISSING_DOLLAR;
      diag.source = DIAGNOSTIC_SOURCE;
      out.push(diag);
    }
  },
};
