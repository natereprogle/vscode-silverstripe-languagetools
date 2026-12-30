/**
 * context.ts
 *
 * The server's shared state: the connection, open documents, settings, and the
 * indexed project.  Handlers import what they need from here.
 */

import * as fs from 'fs';
import {
  CodeLensRefreshRequest,
  createConnection,
  ProposedFeatures,
  TextDocuments,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { SILVERSTRIPE_LANGUAGE_ID } from '../shared/constants';
import { IndexChangedNotification, IndexingNotification } from '../shared/protocol';
import { runDiagnostics } from './features/diagnostics/runDiagnostics';
import { Project } from './features/indexer/project';
import { logError } from './logger';
import { ProjectConfig } from './projectConfig';
import { SettingsService } from './settings';

/** The connection to the editor. `server.ts` starts listening on it. */
export const connection = createConnection(ProposedFeatures.all);
/** The files that are open in the editor, with their unsaved text. */
export const documents = new TextDocuments(TextDocument);
/** What the project's `ssconfig.json` files say. */
export const projectConfig = new ProjectConfig();
/** The settings that apply to a file, from the editor and `ssconfig.json` together. */
export const settings = new SettingsService(connection, projectConfig);

/** Asks the editor to request again what depends on more than one file. */
export const refresh = {
  /** What the editor supports, set when it connects. */
  codeLens: false,
  inlayHints: false,

  /**
   * Asks for a refresh of everything the editor supports.
   *
   * @returns {void} Nothing.  It does not wait for the editor.
   */
  all(): void {
    /**
     * Logs a refused request. What is on screen just stays as it was.
     *
     * @param {unknown} error - What the request was rejected with.
     * @returns {void} Nothing.
     */
    const failed = (error: unknown): void => logError('Could not refresh the editor.', error);
    if (this.codeLens) {
      connection.sendRequest(CodeLensRefreshRequest.type).catch(failed);
    }
    if (this.inlayHints) {
      connection.languages.inlayHint.refresh().catch(failed);
    }
  },
};

/** Index changes can fix or break includes, so re-check what is open. */
export const project = new Project(
  () => {
    publishAllDiagnostics();
    refresh.all();
    void connection.sendNotification(IndexChangedNotification);
  },
  // For the status bar.
  (status) => void connection.sendNotification(IndexingNotification, status)
);

/**
 * Text of the open templates, which may not be saved yet, by path.
 *
 * @returns {Map<string, string>} Path of each open template and its current text.
 */
export function liveTemplates(): Map<string, string> {
  return new Map(
    documents
      .all()
      .filter((d) => d.languageId === SILVERSTRIPE_LANGUAGE_ID)
      .map((d) => [toFsPath(d.uri), d.getText()])
  );
}

/**
 * Checks every open document again.
 *
 * @returns {void} Nothing.  It does not wait for the results.
 */
export function publishAllDiagnostics(): void {
  for (const document of documents.all()) {
    void publishDiagnostics(document);
  }
}

/**
 * Checks one document and sends the problems to the editor.
 *
 * @param {TextDocument} document - The document to check.
 * @returns {Promise<void>} When the result is sent, or turned out to be out of date.
 * @throws {Error} When checking the document fails.
 */
export async function publishDiagnostics(document: TextDocument): Promise<void> {
  const { version } = document;
  const { diagnostics } = await settings.getSettings(document.uri);
  // It may have been edited or closed while waiting; that sends its own update.
  if (documents.get(document.uri)?.version === version) {
    void connection.sendDiagnostics({
      uri: document.uri,
      diagnostics: runDiagnostics(document, project, diagnostics),
    });
  }
}

/**
 * A file as the user sees it: unsaved text if it is open, else what is on disk.
 *
 * @param {string} filePath - The file's path.
 * @returns {string} Its text.
 * @throws {Error} When it is not open and can't be read from disk.
 */
export function readText(filePath: string): string {
  const live = documents.all().find((d) => toFsPath(d.uri) === filePath);
  return live?.getText() ?? fs.readFileSync(filePath, 'utf-8');
}

/**
 * The path on disk that a URI stands for.
 *
 * @param {string} uri - A document or folder URI.
 * @returns {string} The path as this operating system writes it.
 */
export function toFsPath(uri: string): string {
  return URI.parse(uri).fsPath;
}

/**
 * Wrap a request handler: look up its document and turn a crash into an empty
 * result plus a log entry, so one bug never takes the editor feature down.
 *
 * @param {string} name - The feature's name, for the log.
 * @param {(document: TextDocument, params: P) => R | Promise<R>} handler - Answers the
 *   request, given the document.
 * @returns {(params: P) => Promise<R | null>} A handler for the connection. It answers
 *   null when the document is not open or the handler fails.
 */
export function withDocument<P extends { textDocument: { uri: string } }, R>(
  name: string,
  handler: (document: TextDocument, params: P) => R | Promise<R>
): (params: P) => Promise<R | null> {
  return async (params) => {
    const document = documents.get(params.textDocument.uri);
    if (!document) {
      return null;
    }
    try {
      // Awaited here, or a rejection would escape the `catch`.
      return await handler(document, params);
    } catch (error) {
      logError(`${name} failed.`, error, { uri: document.uri });
      return null;
    }
  };
}

/**
 * `withDocument` for templates only.  PHP files are open here too.
 *
 * @param {string} name - The feature's name, for the log.
 * @param {(document: TextDocument, params: P) => R | Promise<R>} handler - Answers the
 *   request, given the template.
 * @returns {(params: P) => Promise<R | null>} A handler for the connection. It answers
 *   null for anything but a template.
 */
export function withTemplate<P extends { textDocument: { uri: string } }, R>(
  name: string,
  handler: (document: TextDocument, params: P) => R | Promise<R>
): (params: P) => Promise<R | null> {
  return withDocument<P, R | null>(name, (document, params) =>
    document.languageId === SILVERSTRIPE_LANGUAGE_ID ? handler(document, params) : null
  );
}
