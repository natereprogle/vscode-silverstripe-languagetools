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
  NotificationType0,
  type Position,
  type Range,
  type TextDocumentIdentifier,
  type WorkspaceEdit,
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

/* ── commands the server asks the client to run ──────────────────────────── */

/** Arguments: document URI, `Position`, `Location[]`. */
export const SHOW_REFERENCES_COMMAND = 'silverstripe.showReferences';
/** Arguments: document URI, `Range`. */
export const EXTRACT_INCLUDE_COMMAND = 'silverstripe.extractInclude';
/** Arguments: document URI, `Range`, and a snippet cut where one level of indentation goes. */
export const SURROUND_COMMAND = 'silverstripe.surroundWith';
/** Arguments: file URI, {@link OpenAfter}. */
export const OPEN_INCLUDE_COMMAND = 'silverstripe.openInclude';

/* ── silverstripe/indexChanged ───────────────────────────────────────────── */

/** Sent after the indexes change, so views built from them can reload. */
export const IndexChangedNotification: NotificationType0 = new NotificationType0(
  'silverstripe/indexChanged'
);

/* ── silverstripe/relatedFiles ───────────────────────────────────────────── */

export interface RelatedFilesParams {
  textDocument: TextDocumentIdentifier;
  position: Position;
}

export interface RelatedFile {
  uri: string;
  label: string;
  /** Path below the workspace folder. */
  description: string;
  /** Left out when there is no better place than where the user last was. */
  position?: Position;
}

/** From a template, the PHP that renders it.  From PHP, the templates it renders. */
export const RelatedFilesRequest: RequestType<RelatedFilesParams, RelatedFile[] | null, void> =
  new RequestType<RelatedFilesParams, RelatedFile[] | null, void>('silverstripe/relatedFiles');

/* ── silverstripe/templateMap ────────────────────────────────────────────── */

export interface TemplateNode {
  uri: string;
  /** Path below `templates/`, without the `Layout` or `Includes` folder. */
  name: string;
  type: 'Includes' | 'Layout' | 'main';
  /** Classes that render it, not counting those that only reach it by include. */
  renderedBy: string[];
  /** `uris` is empty when the include can't be found. */
  includes: { name: string; uris: string[] }[];
  /** Nothing was found that uses it.  Names built at runtime can't be seen. */
  isUnused: boolean;
}

export interface TemplateMapResult {
  templates: TemplateNode[];
}

export const TemplateMapRequest: RequestType0<TemplateMapResult, void> = new RequestType0<
  TemplateMapResult,
  void
>('silverstripe/templateMap');

/* ── silverstripe/extractInclude ─────────────────────────────────────────── */

export type OpenAfter = 'beside' | 'active' | 'no';

export interface ExtractOptionsParams {
  textDocument: TextDocumentIdentifier;
}

export interface ExtractOptionsResult {
  /** Folders to offer, the configured ones first. */
  directories: { path: string; label: string }[];
  /** Whether to ask even though there may be only one. */
  ask: boolean;
}

export const ExtractOptionsRequest: RequestType<ExtractOptionsParams, ExtractOptionsResult | null, void> =
  new RequestType<ExtractOptionsParams, ExtractOptionsResult | null, void>('silverstripe/extractOptions');

export interface ExtractIncludeParams {
  textDocument: TextDocumentIdentifier;
  range: Range;
  /** As typed; the project's naming settings are applied to it. */
  name: string;
  directory: string;
}

export type ExtractIncludeResult =
  | { edit: WorkspaceEdit; uri: string; openAfter: OpenAfter }
  /** Why it can't be done, to show to the user. */
  | { error: string };

export const ExtractIncludeRequest: RequestType<ExtractIncludeParams, ExtractIncludeResult | null, void> =
  new RequestType<ExtractIncludeParams, ExtractIncludeResult | null, void>('silverstripe/extractInclude');
