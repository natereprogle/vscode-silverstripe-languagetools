/**
 * protocol.ts
 *
 * Custom LSP request/notification definitions shared between the client and
 * the server. Keep this file framework-light — both halves import the same
 * `vscode-languageserver-protocol` types so request shapes never drift.
 */

import {
  RequestType,
  type TextDocumentIdentifier,
  type Position,
} from 'vscode-languageserver-protocol';

/* ── silverstripe/autoCloseTag ───────────────────────────────────────────── */

/**
 * Settings forwarded with every auto-close request. The client resolves the
 * user-facing `enabled/disabled/inherit` modes against VS Code's own
 * `html.autoClosingTags` before sending so the server only sees concrete
 * booleans.
 */
export interface AutoCloseTagSettings {
  /** Auto-close plain HTML tags (`<div>` → `</div>`). */
  html: boolean;
  /** Auto-close SilverStripe block tags (`<% if … %>` → `<% end_if %>`). */
  silverstripe: boolean;
}

export interface AutoCloseTagParams {
  textDocument: TextDocumentIdentifier;
  /** Offset immediately *after* the triggering `>` character. */
  position: Position;
  settings: AutoCloseTagSettings;
}

export interface AutoCloseTagResult {
  /** Snippet body (uses `$0` tab-stop, no leading `<` because that was just typed). */
  snippet: string;
  /** Position at which the client should insert the snippet. */
  insertPosition: Position;
  /** Tag kind, surfaced for client-side telemetry / log messages only. */
  kind: 'html' | 'silverstripe';
}

export const AutoCloseTagRequest: RequestType<
  AutoCloseTagParams,
  AutoCloseTagResult | null,
  void
> = new RequestType<AutoCloseTagParams, AutoCloseTagResult | null, void>(
  'silverstripe/autoCloseTag'
);

/* ── silverstripe/reindex ────────────────────────────────────────────────── */

export interface ReindexParams {
  /** When true, force a full rebuild even if a cached index exists. */
  force?: boolean;
}

export interface ReindexResult {
  /** Total number of PHP classes added to the index. */
  classCount: number;
  /** Wall-clock duration of the indexing pass, in milliseconds. */
  durationMs: number;
}

export const ReindexRequest: RequestType<ReindexParams, ReindexResult, void> =
  new RequestType<ReindexParams, ReindexResult, void>('silverstripe/reindex');

/* ── silverstripe/indexerState (server → client notification) ────────────── */

export type IndexerState =
  | { kind: 'idle' }
  | { kind: 'building'; done: number; total: number }
  | { kind: 'ready'; classCount: number }
  | { kind: 'disabled' };
