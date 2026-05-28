/**
 * server.ts
 *
 * Language-server entry point.
 *
 * Spawned as a Node child process by the VS Code extension client (see
 * `src/client/lspClient.ts`).  Speaks JSON-RPC 2.0 over stdio using
 * `vscode-languageserver/node`.
 *
 * Responsibilities of THIS file:
 *
 *   1. Obtain the shared {@link Connection} (singleton in `connection.ts`).
 *   2. Run lifecycle setup once via `registerInitialization()` — this
 *      installs `onInitialize` / `onInitialized` / `onDidChangeConfiguration`
 *      so the server can announce its capabilities and warm up the PHP
 *      indexer when settings allow.
 *   3. Wire each LSP method to its handler in `handlers/on<Feature>.ts`.
 *      Each handler is a pure adapter — the actual feature logic lives in
 *      `features/<feature>/`.
 *   4. Listen for document lifecycle events (`didOpen`, `didChange`,
 *      `didSave`, `didClose`) and route them to the diagnostics runner
 *      and/or the indexer service.
 *   5. Register custom protocol extensions defined in
 *      `src/shared/protocol.ts`:
 *        • `silverstripe/autoCloseTag` — used by the client's
 *          `autoCloseBridge` when the user types `>`.
 *        • `silverstripe/reindex`      — manual PHP index rebuild.
 *
 * This file should stay close to wire-list shaped — adding a new feature
 * is "one handler import + one connection.on<X>() line" so the protocol
 * surface is easy to scan and audit.
 */

import { getConnection } from './connection';
import { documents } from './documents';
import { logError, logInfo } from './logger';
import { registerInitialization, settingsService } from './initialization';

import { handleCompletion } from './handlers/onCompletion';
import { handleHover } from './handlers/onHover';
import { handleDefinition } from './handlers/onDefinition';
import { handleCodeAction } from './handlers/onCodeAction';
import {
  handleFormatting,
  handleRangeFormatting,
} from './handlers/onFormatting';
import { handleAutoCloseTag } from './handlers/onAutoCloseTag';
import { handleReindex } from './handlers/onReindex';

import { AutoCloseTagRequest, ReindexRequest } from '../shared/protocol';
import { runDiagnostics, clearDiagnostics } from './features/diagnostics/runDiagnostics';
import { getIndexService } from './features/indexer/indexService';
import { uriToFsPath } from './workspace';

const connection = getConnection();

registerInitialization(connection);

documents.listen(connection);

/* ── document lifecycle ──────────────────────────────────────────────────── */

documents.onDidChangeContent(async (event) => {
  if (event.document.languageId === 'silverstripe') {
    try {
      await runDiagnostics(connection, event.document);
    } catch (error) {
      logError('Failed to run diagnostics.', error, { uri: event.document.uri });
    }
  }
});

documents.onDidClose((event) => {
  clearDiagnostics(connection, event.document.uri);
});

documents.onDidSave((event) => {
  const fsPath = uriToFsPath(event.document.uri);
  if (!fsPath) {
    return;
  }
  if (fsPath.endsWith('.php')) {
    void getIndexService().updatePhpFile(fsPath);
    return;
  }
  if (fsPath.endsWith('.ss')) {
    getIndexService().scheduleSsRelatedReindex(fsPath, () => event.document.getText());
  }
});

/* ── standard LSP requests ───────────────────────────────────────────────── */

connection.onCompletion(handleCompletion);
connection.onHover(handleHover);
connection.onDefinition(handleDefinition);
connection.onCodeAction(handleCodeAction);
connection.onDocumentFormatting(handleFormatting);
connection.onDocumentRangeFormatting(handleRangeFormatting);

/* ── custom requests ────────────────────────────────────────────────────── */

connection.onRequest(AutoCloseTagRequest.method, handleAutoCloseTag);
connection.onRequest(ReindexRequest.method, handleReindex);

/* ── settings cache forwarding ──────────────────────────────────────────── */

connection.onDidChangeWatchedFiles(() => {
  // Future: invalidate workspace caches if needed.
});

/* ── kick everything off ────────────────────────────────────────────────── */

connection.listen();
logInfo('SilverStripe language server listening on stdio.');

// Touch the settings service so unused-imports linters keep it alive — the
// service is constructed in `initialization.ts` and consumed lazily.
void settingsService;
