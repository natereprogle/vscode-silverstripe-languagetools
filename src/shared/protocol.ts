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
  NotificationType,
  NotificationType0,
  type Position,
  type Range,
  type TextDocumentIdentifier,
  type WorkspaceEdit,
} from 'vscode-languageserver-protocol';

/* ── silverstripe/autoCloseTag ───────────────────────────────────────────── */

/** Sent after each `>` that was typed. */
export interface AutoCloseTagParams {
  textDocument: TextDocumentIdentifier;
  /** Position immediately *after* the triggering `>` character. */
  position: Position;
}

/** What to insert. The answer is null when there is nothing to close. */
export interface AutoCloseTagResult {
  /** Snippet body (uses `$0` tab-stop, no leading `<` because that was just typed). */
  snippet: string;
  /** Position at which the client should insert the snippet. */
  insertPosition: Position;
  /** Tag kind, surfaced for client-side telemetry / log messages only. */
  kind: 'html' | 'silverstripe';
}

/** Asks which closing tag belongs after the `>` that was just typed. */
export const AutoCloseTagRequest: RequestType<
  AutoCloseTagParams,
  AutoCloseTagResult | null,
  void
> = new RequestType<AutoCloseTagParams, AutoCloseTagResult | null, void>(
  'silverstripe/autoCloseTag'
);

/* ── silverstripe/reindex ────────────────────────────────────────────────── */

/** What was found, to report to the user. */
export interface ReindexResult {
  classCount: number;
  templateCount: number;
  /** Wall-clock duration of the indexing pass, in milliseconds. */
  durationMs: number;
}

/** Asks to rebuild the whole index, whether or not anything changed. */
export const ReindexRequest: RequestType0<ReindexResult, void> = new RequestType0<
  ReindexResult,
  void
>('silverstripe/reindex');

/* ── silverstripe/indexing ───────────────────────────────────────────────── */

/** Where a full build of the index is.  `started` is always followed by one of the others. */
export type IndexingStatus =
  | { state: 'started' }
  | { state: 'finished'; result: ReindexResult }
  | { state: 'failed' };

/** Sent when a full build starts and ends, but not for changes to a few files. */
export const IndexingNotification: NotificationType<IndexingStatus> = new NotificationType<IndexingStatus>(
  'silverstripe/indexing'
);

/* ── silverstripe/embeddedScript ─────────────────────────────────────────── */

/** A place in a template, and what the user wants to know there. */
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

/** The active file, and the cursor, which may be on one template name of several. */
export interface RelatedFilesParams {
  textDocument: TextDocumentIdentifier;
  position: Position;
}

/** A file to go to. */
export interface RelatedFile {
  uri: string;
  /** Class or file name. */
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

/** One template of the project, for the Template Map. */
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

/** Every template of the project. */
export interface TemplateMapResult {
  templates: TemplateNode[];
}

/** Asks for everything the Template Map shows. */
export const TemplateMapRequest: RequestType0<TemplateMapResult, void> = new RequestType0<
  TemplateMapResult,
  void
>('silverstripe/templateMap');

/* ── silverstripe/extractInclude ─────────────────────────────────────────── */

/** Where to open a new include: next to the template, in its place, or not at all. */
export type OpenAfter = 'beside' | 'active' | 'no';

/** The template to extract from, which decides where includes may go. */
export interface ExtractOptionsParams {
  textDocument: TextDocumentIdentifier;
}

/** What to ask the user before extracting. */
export interface ExtractOptionsResult {
  /** Folders to offer, the configured ones first. */
  directories: { path: string; label: string }[];
  /** Whether to ask even though there may be only one. */
  ask: boolean;
}

/** Asks which folders to offer for a new include. */
export const ExtractOptionsRequest: RequestType<ExtractOptionsParams, ExtractOptionsResult | null, void> =
  new RequestType<ExtractOptionsParams, ExtractOptionsResult | null, void>('silverstripe/extractOptions');

/** What to extract, and the user's answers. */
export interface ExtractIncludeParams {
  textDocument: TextDocumentIdentifier;
  range: Range;
  /** As typed; the project's naming settings are applied to it. */
  name: string;
  directory: string;
}

/** The edit for the client to apply, or the reason there is none. */
export type ExtractIncludeResult =
  | { edit: WorkspaceEdit; uri: string; openAfter: OpenAfter }
  /** Why it can't be done, to show to the user. */
  | { error: string };

/** Asks for the edit that moves the selection into a new include. */
export const ExtractIncludeRequest: RequestType<ExtractIncludeParams, ExtractIncludeResult | null, void> =
  new RequestType<ExtractIncludeParams, ExtractIncludeResult | null, void>('silverstripe/extractInclude');
