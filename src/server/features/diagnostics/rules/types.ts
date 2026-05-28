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
import type { IgnoreMap } from './ignoreDirectives';

export interface RuleCollectContext {
  /** The full text of the document being analysed. */
  source: string;
  /** The LSP text document being analysed (use for positionAt/offsetAt). */
  document: TextDocument;
  /** Pre-built suppression map derived from ignore directives in `source`. */
  ignoreMap: IgnoreMap;
  /** Mutable array that the rule should push produced diagnostics into. */
  out: Diagnostic[];
  /**
   * Workspace-derived data needed by rules.  Rules that don't need it can
   * ignore it; rules that depend on the filesystem read this map of paths
   * they should treat as authoritative `templates/` directories.
   */
  workspace: {
    /** Absolute paths of every workspace `templates/` directory. */
    templateDirs: string[];
    /** `(absolutePath) => boolean` — used by file-existence checks. */
    fileExists: (absolutePath: string) => boolean;
    /** Absolute filesystem path of the source document, when known. */
    documentFsPath: string | null;
  };
}

export interface DiagnosticRule {
  /** Unique diagnostic code (e.g. `'SS_E001'`).  Quick-fix matching key. */
  code: string;
  /** Run the rule against the document; rules must not throw. */
  collect(context: RuleCollectContext): void;
}
