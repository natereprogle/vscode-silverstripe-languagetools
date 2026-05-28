/**
 * lspClient.ts
 *
 * Constructs the {@link LanguageClient} that bridges VS Code to the
 * SilverStripe language server child process.
 *
 * Configuration highlights:
 *
 *   • `serverModule` — absolute path to the compiled
 *     `dist/server/server.js` bundle.  The path is resolved through
 *     `context.asAbsolutePath` so it works for both the marketplace
 *     install layout and `--extensionDevelopmentPath` launches.
 *
 *   • `transport: TransportKind.ipc` — Node IPC pipe between extension
 *     host and server.  Slightly faster and more robust than stdio for
 *     in-process Node-to-Node communication.
 *
 *   • `debug.options.execArgv` — `--nolazy --inspect=6009` so a
 *     developer can attach a debugger to the spawned server when the
 *     extension is launched in debug mode.
 *
 *   • `documentSelector` — only `.ss` files trigger LSP requests; HTML /
 *     PHP files are untouched by the language client itself.  The
 *     server still indexes PHP because the client watches `*.php`
 *     through `synchronize.fileEvents` and the server reacts to the
 *     resulting file-change notifications.
 *
 *   • `initializationOptions.storagePath` — `context.globalStorageUri`
 *     fsPath, used by the index service to persist `phpIndex.json`.
 *
 *   • `outputChannel` + `traceOutputChannel` — share the single
 *     "SilverStripe Language Tools" output channel created in
 *     `logger.ts` so the user has one place to look for both client
 *     activation messages and LSP traces.
 */

import * as path from 'path';
import * as vscode from 'vscode';
import {
  LanguageClient,
  TransportKind,
  type LanguageClientOptions,
  type ServerOptions,
} from 'vscode-languageclient/node';

import { getOutputChannel, logInfo } from './logger';
import { SILVERSTRIPE_LANGUAGE_ID } from '../shared/constants';

/**
 * Boot the LSP client and start the server.  The extension keeps a single
 * instance for its lifetime; nothing here is reentrant.
 */
export function createLanguageClient(context: vscode.ExtensionContext): LanguageClient {
  const serverModule = context.asAbsolutePath(path.join('dist', 'server', 'server.js'));

  const serverOptions: ServerOptions = {
    run: {
      module: serverModule,
      transport: TransportKind.ipc,
    },
    debug: {
      module: serverModule,
      transport: TransportKind.ipc,
      options: { execArgv: ['--nolazy', '--inspect=6009'] },
    },
  };

  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ scheme: 'file', language: SILVERSTRIPE_LANGUAGE_ID }],
    synchronize: {
      configurationSection: 'silverstripe',
      fileEvents: [vscode.workspace.createFileSystemWatcher('**/*.{php,ss}')],
    },
    initializationOptions: {
      storagePath: context.globalStorageUri.fsPath,
    },
    outputChannel: getOutputChannel(),
    traceOutputChannel: getOutputChannel(),
  };

  const client = new LanguageClient(
    'silverstripeLanguageServer',
    'SilverStripe Language Server',
    serverOptions,
    clientOptions
  );

  logInfo('Starting SilverStripe Language Server.', {
    serverModule,
  });

  return client;
}
