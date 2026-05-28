/**
 * extension.ts
 *
 * VS Code extension entry point — kept deliberately thin.
 *
 * Everything that is genuinely *language* logic lives in the LSP server
 * (`src/server/`).  This file owns only the editor-side concerns that
 * must touch the VS Code API directly:
 *
 *   1. Boot the language client via {@link createLanguageClient}.  The
 *      client is configured to forward `silverstripe.*` settings, watch
 *      `.ss` / `.php` files, and pipe LSP traces into a shared output
 *      channel.
 *
 *   2. Register VS Code commands ({@link registerCommands}):
 *        • `silverstripe.forceFormat`    — manual SS formatter for
 *          non-SS files.
 *        • `silverstripe.reindexProject` — sends the custom
 *          `silverstripe/reindex` request to the server.
 *
 *   3. Wire the auto-close bridge ({@link registerAutoCloseBridge}).  The
 *      decision to insert `</div>` or `<% end_if %>` happens server-side;
 *      we just listen for the `>` keystroke and forward it through
 *      `silverstripe/autoCloseTag`, then apply the result via
 *      `editor.insertSnippet` (which is a VS Code-only operation).
 *
 *   4. Catch top-level errors and report them to the output channel so
 *      the user has a single place to look when something misbehaves.
 *
 * Deactivation cleanly stops the language client — the underlying child
 * process exits as a result.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';

import { createLanguageClient } from './lspClient';
import { registerCommands } from './commands';
import { registerAutoCloseBridge } from './autoCloseBridge';
import { logError, logInfo } from './logger';

let client: LanguageClient | null = null;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  logInfo('Activating SilverStripe extension.', {
    extensionPath: context.extensionPath,
  });

  process.on('unhandledRejection', (reason) => {
    logError('Unhandled promise rejection in extension host.', reason);
  });

  process.on('uncaughtException', (error) => {
    logError('Uncaught exception in extension host.', error);
  });

  try {
    client = createLanguageClient(context);

    registerCommands(context, client);
    registerAutoCloseBridge(context, client);

    await client.start();
    logInfo('SilverStripe language server started.');
  } catch (error) {
    logError('Extension activation failed.', error);
    void vscode.window.showErrorMessage(
      'SilverStripe Language Tools failed to start. Check Output > SilverStripe Language Tools for details.'
    );
  }
}

export async function deactivate(): Promise<void> {
  if (!client) {
    return;
  }
  try {
    await client.stop();
    logInfo('SilverStripe language server stopped.');
  } catch (error) {
    logError('Failed to stop SilverStripe language server cleanly.', error);
  }
}
