/**
 * context.ts
 *
 * The server's shared state: the connection, open documents, settings, and the
 * indexed project.  Handlers import what they need from here.
 */

import {
  createConnection,
  ProposedFeatures,
  TextDocuments,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { runDiagnostics } from './features/diagnostics/runDiagnostics';
import { Project } from './features/indexer/project';
import { logError } from './logger';
import { ProjectConfig } from './projectConfig';
import { SettingsService } from './settings';

export const connection = createConnection(ProposedFeatures.all);
export const documents = new TextDocuments(TextDocument);
export const projectConfig = new ProjectConfig();
export const settings = new SettingsService(connection, projectConfig);

/** Index changes can fix or break includes, so re-check what is open. */
export const project = new Project(publishAllDiagnostics);

export function publishAllDiagnostics(): void {
  for (const document of documents.all()) {
    void publishDiagnostics(document);
  }
}

export async function publishDiagnostics(document: TextDocument): Promise<void> {
  if (document.languageId !== 'silverstripe') {
    return;
  }
  const { version } = document;
  const { diagnostics } = await settings.getSettings(document.uri);
  // It may have been edited or closed while waiting; that sends its own update.
  if (documents.get(document.uri)?.version === version) {
    void connection.sendDiagnostics({
      uri: document.uri,
      diagnostics: runDiagnostics(document, project.templates, diagnostics),
    });
  }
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
