/**
 * related.ts
 *
 * "Go to Template or PHP Class": one shortcut there and back.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';

import { SILVERSTRIPE_LANGUAGE_ID } from '../shared/constants';
import { RelatedFilesRequest, type RelatedFile } from '../shared/protocol';
import { registerCommand } from './commands';

/**
 * Registers "Go to Template or PHP Class".
 *
 * @param {vscode.ExtensionContext} context - The extension's context, which removes the
 *   command on deactivation.
 * @param {LanguageClient} client - The client that talks to the server.
 * @returns {void} Nothing.
 * @throws {Error} When the command exists already.
 */
export function registerRelated(context: vscode.ExtensionContext, client: LanguageClient): void {
  /** File → the file this command last left to get there. */
  const cameFrom = new Map<string, string>();
  registerCommand(context, 'silverstripe.goToRelated', () => goToRelated(client, cameFrom));
}

/**
 * Goes from the active editor to its counterpart, asking which one if there are several.
 *
 * @param {LanguageClient} client - The client that talks to the server.
 * @param {Map<string, string>} cameFrom - Which file led to which. Updated with this
 *   move.
 * @returns {Promise<void>} When the file is open, or there is nothing to go to.
 * @throws {Error} When the server can't be asked or the file can't be opened.
 */
async function goToRelated(client: LanguageClient, cameFrom: Map<string, string>): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const language = editor?.document.languageId;
  if (!editor || (language !== SILVERSTRIPE_LANGUAGE_ID && language !== 'php')) {
    void vscode.window.showInformationMessage('Open a SilverStripe template or a PHP class first.');
    return;
  }
  // The server decides, as it knows what renders what.
  const from = editor.document.uri.toString();
  const files = await client.sendRequest(RelatedFilesRequest, {
    textDocument: { uri: from },
    position: client.code2ProtocolConverter.asPosition(editor.selection.active),
  });
  if (!files?.length) {
    void vscode.window.showInformationMessage(
      language === 'php' ? 'No template was found for this class.' : 'No PHP was found that renders this template.'
    );
    return;
  }

  // Coming back is the most likely choice, so Enter is enough.
  const previous = cameFrom.get(from);
  /**
   * Whether going to a file would be going back.
   *
   * @param {RelatedFile} f - A file the server found.
   * @returns {boolean} True for the file this one was opened from.
   */
  const isPrevious = (f: RelatedFile): boolean => vscode.Uri.parse(f.uri).toString() === previous;
  const sorted = [...files].sort((a, b) => Number(isPrevious(b)) - Number(isPrevious(a)));
  // Only ask when there is a choice.
  const chosen =
    sorted.length === 1
      ? sorted[0]
      : (
          await vscode.window.showQuickPick(
            sorted.map((file) => ({ label: file.label, description: file.description, file })),
            { placeHolder: language === 'php' ? 'Template to open' : 'Rendered by', matchOnDescription: true }
          )
        )?.file;
  if (!chosen) {
    return;
  }
  const uri = vscode.Uri.parse(chosen.uri);
  // Remembered under the file being opened, so that the next move can go back.
  cameFrom.set(uri.toString(), from);
  // Without a position, VS Code restores where the user was.
  const position =
    chosen.position && !isPrevious(chosen) ? client.protocol2CodeConverter.asPosition(chosen.position) : undefined;
  await vscode.window.showTextDocument(uri, position && { selection: new vscode.Range(position, position) });
}
