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

import { createAutoCloseMiddleware } from './autoCloseBridge';
import { createScriptMiddleware } from './embeddedScript';
import { getOutputChannel, logInfo } from './logger';
import { createTraceChannel } from './trace';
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
      configurationSection: ['silverstripe', 'html.autoClosingTags'],
      fileEvents: [
        vscode.workspace.createFileSystemWatcher('**/*.{php,ss}'),
        vscode.workspace.createFileSystemWatcher('**/_config/**/*.{yml,yaml}'),
        vscode.workspace.createFileSystemWatcher('**/lang/*.{yml,yaml}'),
        vscode.workspace.createFileSystemWatcher('**/ssconfig.{json,json5}'),
        vscode.workspace.createFileSystemWatcher('**/vendor/composer/installed.json'),
      ],
    },
    middleware: {
      ...createScriptMiddleware(context, () => client),
      ...createAutoCloseMiddleware(() => client),
    },
    outputChannel: getOutputChannel(),
    traceOutputChannel: createTraceChannel(),
  };

  const client: LanguageClient = new LanguageClient(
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
