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
 *   3. Apply `silverstripe.trace.server` ({@link registerTrace}).
 *
 *   4. Ask for a name and folder when extracting an include
 *      ({@link registerIncludes}), insert blocks around a selection
 *      ({@link registerSurround}), move between templates and PHP
 *      ({@link registerRelated}), and draw the Template Map
 *      ({@link registerTemplateMap}).
 *
 *   5. Show what is new after an update ({@link announceUpdate}), and
 *      indexing progress in the status bar ({@link registerIndexStatus}).
 *
 *   6. Catch top-level errors and report them to the output channel so
 *      the user has a single place to look when something misbehaves.
 *
 * Deactivation cleanly stops the language client — the underlying child
 * process exits as a result.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';

import { createLanguageClient } from './lspClient';
import { registerCommands } from './commands';
import { askToIndex } from './indexPrompt';
import { registerIndexStatus } from './indexStatus';
import { registerIncludes } from './includes';
import { registerRelated } from './related';
import { registerSurround } from './surround';
import { registerTemplateMap } from './templateMap';
import { registerTrace } from './trace';
import { announceUpdate, registerWhatsNew } from './whatsNew';
import { logError, logInfo } from './logger';

/** The running client, kept so that it can be stopped. */
let client: LanguageClient | null = null;

/**
 * Called by VS Code when the extension is first needed. Failures are logged and shown to
 * the user.
 *
 * @param {vscode.ExtensionContext} context - Supplied by VS Code. Holds paths, stored
 *   state, and what to dispose of.
 * @returns {Promise<void>} When the language server is running, or has failed to start.
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  logInfo('Activating SilverStripe extension.', {
    extensionPath: context.extensionPath,
  });

  // Before the server, so that the page works even when that fails to start.
  registerWhatsNew(context);
  void announceUpdate(context);

  try {
    client = createLanguageClient(context);

    // Everything that uses the client is registered before it starts.
    registerCommands(context, client);
    registerIndexStatus(context, client);
    registerIncludes(context, client);
    registerRelated(context, client);
    registerSurround(context, client);
    registerTemplateMap(context, client);

    // What comes next needs a running server.
    await client.start();
    registerTrace(context, client);
    logInfo('SilverStripe language server started.');
    void askToIndex();
  } catch (error) {
    logError('Extension activation failed.', error);
    void vscode.window.showErrorMessage(
      'SilverStripe Language Tools failed to start. Check Output > SilverStripe Language Tools for details.'
    );
  }
}

/**
 * Called by VS Code when the extension is turned off or the window closes.
 *
 * @returns {Promise<void>} When the server has stopped.  A failure is only logged.
 */
export async function deactivate(): Promise<void> {
  // Activation failed before there was a client.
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
