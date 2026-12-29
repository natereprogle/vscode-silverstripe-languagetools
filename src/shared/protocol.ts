/**
 * protocol.ts
 *
 * Custom LSP request/notification definitions shared between the client and
 * the server. Keep this file framework-light — both halves import the same
 * `vscode-languageserver-protocol` types so request shapes never drift.
 */

import {
  RequestType,
  RequestType0,
  type TextDocumentIdentifier,
  type Position,
} from 'vscode-languageserver-protocol';

/* ── silverstripe/autoCloseTag ───────────────────────────────────────────── */

export interface AutoCloseTagParams {
  textDocument: TextDocumentIdentifier;
  /** Offset immediately *after* the triggering `>` character. */
  position: Position;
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

export interface ReindexResult {
  classCount: number;
  templateCount: number;
  /** Wall-clock duration of the indexing pass, in milliseconds. */
  durationMs: number;
}

export const ReindexRequest: RequestType0<ReindexResult, void> = new RequestType0<
  ReindexResult,
  void
>('silverstripe/reindex');

/* ── silverstripe/embeddedScript ─────────────────────────────────────────── */

export interface EmbeddedScriptParams {
  textDocument: TextDocumentIdentifier;
  position: Position;
  feature: 'completion' | 'hover' | 'signature';
}

/**
 * The document with everything but JavaScript blanked out, or null when the
 * position is not JavaScript or SilverStripe has its own answer there.
 */
export const EmbeddedScriptRequest: RequestType<EmbeddedScriptParams, string | null, void> =
  new RequestType<EmbeddedScriptParams, string | null, void>('silverstripe/embeddedScript');
