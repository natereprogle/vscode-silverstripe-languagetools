/**
 * commands.ts
 *
 * Register the VS Code command palette entries that delegate to the LSP:
 *   - `silverstripe.forceFormat`     → format active document as SS template
 *   - `silverstripe.reindexProject`  → ask the server to rebuild the PHP index
 * Also `registerCommand`, which the other files register theirs with.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';

import { isIndexingEnabled, offerToEnable } from './indexPrompt';
import { logError, logInfo } from './logger';
import { ReindexRequest } from '../shared/protocol';

/** Register a command that reports its own failures. */
export function registerCommand<A extends unknown[]>(
  context: vscode.ExtensionContext,
  command: string,
  run: (...args: A) => Promise<unknown>
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(command, async (...args: A) => {
      try {
        await run(...args);
      } catch (error) {
        logError(`${command} failed.`, error);
        void vscode.window.showErrorMessage(`SilverStripe: ${error instanceof Error ? error.message : String(error)}`);
      }
    })
  );
}

export function registerCommands(
  context: vscode.ExtensionContext,
  client: LanguageClient
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('silverstripe.forceFormat', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        void vscode.window.showInformationMessage('No active editor.');
        return;
      }
      const langId = editor.document.languageId;
      if (langId !== 'silverstripe' && langId !== 'html') {
        const proceed = await vscode.window.showWarningMessage(
          `This file is not an HTML or SilverStripe template (language: ${langId}). Format anyway?`,
          'Yes',
          'No'
        );
        if (proceed !== 'Yes') {
          return;
        }
      }
      logInfo('Force format requested.', {
        languageId: editor.document.languageId,
        uri: editor.document.uri.toString(),
      });
      // Always use the SS formatter — temporarily set the language id when
      // the document isn't already a SilverStripe one so the LSP picks up
      // the request, then revert.
      const originalLangId = editor.document.languageId;
      const needsSwitch = originalLangId !== 'silverstripe';
      let documentToFormat = editor.document;
      if (needsSwitch) {
        documentToFormat = await vscode.languages.setTextDocumentLanguage(
          editor.document,
          'silverstripe'
        );
      }
      try {
        await vscode.commands.executeCommand('editor.action.formatDocument');
      } finally {
        if (needsSwitch) {
          await vscode.languages.setTextDocumentLanguage(documentToFormat, originalLangId);
        }
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('silverstripe.reindexProject', async () => {
      try {
        if (!isIndexingEnabled() && !(await offerToEnable())) {
          return;
        }
        logInfo('Re-index project requested.');
        const result = await client.sendRequest(ReindexRequest);
        void vscode.window.showInformationMessage(
          `SilverStripe: indexed ${result.classCount} classes and ${result.templateCount} templates in ${result.durationMs} ms.`
        );
      } catch (error) {
        logError('Re-index request failed.', error);
        void vscode.window.showErrorMessage(
          `SilverStripe: failed to reindex project — ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    })
  );
}
