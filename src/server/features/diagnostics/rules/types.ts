/**
 * types.ts
 *
 * Shared contracts for the SilverStripe diagnostics rule system.
 *
 * Every rule in this folder implements {@link DiagnosticRule}.  Rules are
 * stateless and receive a {@link RuleCollectContext} once per diagnostics
 * pass, pushing zero or more LSP {@link Diagnostic} objects into
 * `context.out`.
 */

import type { Diagnostic } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { DiagnosticLevel } from '../../../settings';
import type { Project } from '../../indexer/project';
import type { ScopedLookup } from '../../template/scopedLookups';
import type { IgnoreMap } from './ignoreDirectives';

/** The parts of the project that rules may use. */
export type RuleProject = Pick<Project, 'knowsPhp' | 'model' | 'php' | 'templates' | 'translations'>;

/** Everything a rule is given for one pass over a document. */
export interface RuleCollectContext {
  /** The full text of the document being analysed. */
  source: string;
  /** The LSP text document being analysed (use for positionAt/offsetAt). */
  document: TextDocument;
  /** Pre-built suppression map derived from ignore directives in `source`. */
  ignoreMap: IgnoreMap;
  /** Mutable array that the rule should push produced diagnostics into. */
  out: Diagnostic[];
  /** The indexed project; empty until indexing finishes. */
  project: RuleProject;
  /** Every variable and its scope.  Worked out once and shared by the rules. */
  lookups: () => ScopedLookup[];
}

/** A check that `runDiagnostics.ts` runs over each document. */
export interface DiagnosticRule {
  /** Unique diagnostic code (e.g. `'SS_E001'`).  Quick-fix matching key. */
  code: string;
  /** Name under `silverstripe.diagnostics` and in `ssconfig.json`. */
  setting: string;
  /** The kind of file it checks.  Templates, unless it says otherwise. */
  language?: 'php';
  /** Level when nothing configures it.  The runner applies the level. */
  defaultLevel: DiagnosticLevel;
  /**
   * Run the rule against the document; rules must not throw.
   *
   * @param context - The document, the project, and where to put the results.
   * @returns Nothing; problems are pushed to `context.out`.
   */
  collect(context: RuleCollectContext): void;
}
