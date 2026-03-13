/**
 * types.ts
 *
 * Shared type contracts for the SilverStripe diagnostics rule system.
 *
 * Every rule in this folder implements {@link DiagnosticRule} and receives
 * a {@link RuleCollectContext} when the provider runs a diagnostics pass.
 * Rules push zero or more {@link vscode.Diagnostic} objects into
 * `context.out`; the provider then forwards the combined array to VS Code.
 */

import * as vscode from 'vscode';
import type { IgnoreMap } from './ignoreDirectives';

/**
 * The `source` field used for every diagnostic produced by this extension.
 * VS Code displays this string next to each diagnostic in the Problems panel.
 */
export const DIAGNOSTIC_SOURCE = 'silverstripe';

/**
 * The data bundle passed to {@link DiagnosticRule.collect} for each
 * diagnostics pass.
 */
export interface RuleCollectContext {
  /** The full text of the document being analysed. */
  source: string;
  /** The VS Code document being analysed. */
  document: vscode.TextDocument;
  /** Pre-built suppression map derived from ignore directives in `source`. */
  ignoreMap: IgnoreMap;
  /** Mutable array that the rule should push produced diagnostics into. */
  out: vscode.Diagnostic[];
}

/**
 * Contract that every diagnostics rule must satisfy.
 *
 * A rule is a stateless object with a unique diagnostic code and a
 * `collect` method that inspects the source and appends any findings to
 * `context.out`.  Rules must not throw; they should silently skip
 * constructs they cannot parse.
 */
export interface DiagnosticRule {
  /**
   * The unique diagnostic code this rule produces (e.g. `'SS_E001'`).
   * Used by the quick-fix provider to match fixes to diagnostics.
   */
  code: string;
  /**
   * Run the rule against the given document and append any diagnostics to
   * `context.out`.
   *
   * @param context - Immutable snapshot of the document and suppression state,
   *   plus the mutable `out` array to receive results.
   */
  collect(context: RuleCollectContext): void;
}
