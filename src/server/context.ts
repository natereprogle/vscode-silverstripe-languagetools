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
import { IndexChangedNotification } from '../shared/protocol';
import { runDiagnostics } from './features/diagnostics/runDiagnostics';
import { Project } from './features/indexer/project';
import { logError } from './logger';
import { ProjectConfig } from './projectConfig';
import { SettingsService } from './settings';

export const connection = createConnection(ProposedFeatures.all);
export const documents = new TextDocuments(TextDocument);
export const projectConfig = new ProjectConfig();
export const settings = new SettingsService(connection, projectConfig);

/** Asks the editor to request again what depends on more than one file. */
export const refresh = {
  /** What the editor supports, set when it connects. */
  codeLens: false,
  inlayHints: false,

  all(): void {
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
export const project = new Project(() => {
  publishAllDiagnostics();
  refresh.all();
  void connection.sendNotification(IndexChangedNotification);
});

/** Text of the open templates, which may not be saved yet, by path. */
export function liveTemplates(): Map<string, string> {
  return new Map(
    documents
      .all()
      .filter((d) => d.languageId === SILVERSTRIPE_LANGUAGE_ID)
      .map((d) => [toFsPath(d.uri), d.getText()])
  );
}

export function publishAllDiagnostics(): void {
  for (const document of documents.all()) {
    void publishDiagnostics(document);
  }
}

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

/** A file as the user sees it: unsaved text if it is open, else what is on disk. */
export function readText(filePath: string): string {
  const live = documents.all().find((d) => toFsPath(d.uri) === filePath);
  return live?.getText() ?? fs.readFileSync(filePath, 'utf-8');
}

export function toFsPath(uri: string): string {
  return URI.parse(uri).fsPath;
}

/**
 * Wrap a request handler: look up its document and turn a crash into an empty
 * result plus a log entry, so one bug never takes the editor feature down.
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
      return await handler(document, params);
    } catch (error) {
      logError(`${name} failed.`, error, { uri: document.uri });
      return null;
    }
  };
}

/** `withDocument` for templates only.  PHP files are open here too. */
export function withTemplate<P extends { textDocument: { uri: string } }, R>(
  name: string,
  handler: (document: TextDocument, params: P) => R | Promise<R>
): (params: P) => Promise<R | null> {
  return withDocument<P, R | null>(name, (document, params) =>
    document.languageId === SILVERSTRIPE_LANGUAGE_ID ? handler(document, params) : null
  );
}
