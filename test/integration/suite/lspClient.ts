/**
 * lspClient.ts (test helper)
 *
 * Spawn the compiled language server as a child process and talk to it
 * over JSON-RPC.  This is used by the integration tests to exercise the
 * full wire protocol without needing a VS Code instance.
 */

import * as path from 'path';
import * as cp from 'child_process';
import { URI } from 'vscode-uri';
import {
  createProtocolConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type ProtocolConnection,
  InitializeRequest,
  InitializedNotification,
  ShutdownRequest,
  ExitNotification,
  DidOpenTextDocumentNotification,
  DidChangeTextDocumentNotification,
  DidCloseTextDocumentNotification,
  PublishDiagnosticsNotification,
  CompletionRequest,
  HoverRequest,
  DocumentFormattingRequest,
  CodeActionRequest,
  ConfigurationRequest,
  type PublishDiagnosticsParams,
  type Diagnostic,
} from 'vscode-languageserver-protocol/node';

// A running server.  `diagnostics` holds the latest ones it published for each URI.
export interface LspHandle {
  connection: ProtocolConnection;
  diagnostics: Map<string, Diagnostic[]>;
  shutdown(): Promise<void>;
}

// `__dirname` after compilation lives under `out-test/test/integration/suite/`.
// The compiled server bundle lives at `<project>/dist/server/server.js`.
const SERVER_PATH = path.resolve(__dirname, '..', '..', '..', '..', 'dist', 'server', 'server.js');

/**
 * Start a server and complete the handshake with it.
 *
 * @param {string} folder - Opened as the workspace.  Without it, no folder is open.
 * @param {object} settings - Its `silverstripe.*` settings.  Without it, the client says
 *   it has
 * none to give.
 * @returns {Promise<LspHandle>} The connection, the diagnostics received so far, and a
 *   way to stop the server.
 */
export async function startServer(folder?: string, settings?: object): Promise<LspHandle> {
  const child = cp.spawn(process.execPath, [SERVER_PATH, '--stdio'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  child.stderr.on('data', (data: Buffer) => {
    // Surface server stderr in test output for debugging.
    process.stderr.write(`[server stderr] ${data.toString()}`);
  });

  const connection = createProtocolConnection(
    new StreamMessageReader(child.stdout),
    new StreamMessageWriter(child.stdin)
  );

  const diagnostics = new Map<string, Diagnostic[]>();
  connection.onNotification(
    PublishDiagnosticsNotification.type,
    (params: PublishDiagnosticsParams) => {
      diagnostics.set(params.uri, params.diagnostics);
    }
  );

  // The server asks for several sections at once; each gets the same object.
  connection.onRequest(ConfigurationRequest.type, ({ items }) => items.map(() => settings));
  connection.listen();

  await connection.sendRequest(InitializeRequest.type, {
    processId: process.pid,
    rootUri: null,
    workspaceFolders: folder ? [{ uri: URI.file(folder).toString(), name: 'site' }] : null,
    capabilities: {
      textDocument: {
        publishDiagnostics: {},
        completion: { completionItem: { snippetSupport: true } },
        hover: { contentFormat: ['markdown'] },
        codeAction: {},
        formatting: {},
      },
      workspace: { configuration: settings !== undefined, workspaceFolders: false },
    },
    initializationOptions: {},
  });
  await connection.sendNotification(InitializedNotification.type, {});

  return {
    connection,
    diagnostics,
    /**
     * Asks the server to stop, then makes sure that it has.
     *
     * @returns {Promise<void>} Resolves once the process has been told to end.
     */
    async shutdown() {
      try {
        await connection.sendRequest(ShutdownRequest.type);
      } catch {
        // Best-effort — server may already be tearing down.
      }
      try {
        connection.sendNotification(ExitNotification.method);
      } catch {
        // Same.
      }
      child.kill();
    },
  };
}

/**
 * Open a document on the server and wait briefly for diagnostics.
 *
 * @param {LspHandle} handle - The server.
 * @param {string} uri - URI of the document, which need not exist on disk.
 * @param {string} text - Its contents.
 * @param {string} languageId - Its language, `silverstripe` or `php`.
 * @returns {Promise<void>} Resolves after the wait.
 */
export async function openDocument(
  handle: LspHandle,
  uri: string,
  text: string,
  languageId = 'silverstripe'
): Promise<void> {
  await handle.connection.sendNotification(DidOpenTextDocumentNotification.type, {
    textDocument: { uri, languageId, version: 1, text },
  });
  await sleep(120);
}

/**
 * Replace the text of an open document and wait briefly for diagnostics.
 *
 * @param {LspHandle} handle - The server.
 * @param {string} uri - URI of the document.
 * @param {string} text - Its new contents.
 * @param {number} version - Its new version, higher than the last.
 * @returns {Promise<void>} Resolves after the wait.
 */
export async function changeDocument(
  handle: LspHandle,
  uri: string,
  text: string,
  version: number
): Promise<void> {
  await handle.connection.sendNotification(DidChangeTextDocumentNotification.type, {
    textDocument: { uri, version },
    contentChanges: [{ text }],
  });
  await sleep(80);
}

/**
 * Close a document on the server.
 *
 * @param {LspHandle} handle - The server.
 * @param {string} uri - URI of the document.
 * @returns {Promise<void>} Resolves once the message is sent.
 */
export async function closeDocument(
  handle: LspHandle,
  uri: string
): Promise<void> {
  await handle.connection.sendNotification(DidCloseTextDocumentNotification.type, {
    textDocument: { uri },
  });
}

export {
  CompletionRequest,
  HoverRequest,
  DocumentFormattingRequest,
  CodeActionRequest,
};

/**
 * Waits for a while.
 *
 * @param {number} ms - Milliseconds.
 * @returns {Promise<void>} Resolves after that time.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
