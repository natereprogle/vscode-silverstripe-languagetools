/**
 * includes.ts
 *
 * The parts of creating includes that need the editor: asking for a name and a
 * folder, applying the server's edit, and opening the result.  Also shows the
 * server's lists of references, which VS Code only accepts as its own objects.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import type { Location, Position, Range } from 'vscode-languageserver-protocol';

import { SILVERSTRIPE_LANGUAGE_ID } from '../shared/constants';
import {
  EXTRACT_INCLUDE_COMMAND,
  ExtractIncludeRequest,
  ExtractOptionsRequest,
  OPEN_INCLUDE_COMMAND,
  SHOW_REFERENCES_COMMAND,
  type ExtractOptionsResult,
  type OpenAfter,
} from '../shared/protocol';
import { registerCommand } from './commands';

/**
 * Registers the commands for creating includes and for showing references.
 *
 * @param {vscode.ExtensionContext} context - The extension's context, which removes the
 *   commands on deactivation.
 * @param {LanguageClient} client - The client that talks to the server.
 * @returns {void} Nothing.
 * @throws {Error} When one of the commands exists already.
 */
export function registerIncludes(context: vscode.ExtensionContext, client: LanguageClient): void {
  // Run by the lightbulb with arguments, or from the Command Palette without.
  registerCommand(context, EXTRACT_INCLUDE_COMMAND, (uri?: string, range?: Range) => extractInclude(client, uri, range));
  // Run after the quick fix that creates a missing include.
  registerCommand(context, OPEN_INCLUDE_COMMAND, (uri: string, openAfter: OpenAfter) => openInclude(vscode.Uri.parse(uri), openAfter));
  // Run by the server's code lenses. Its plain objects are converted to VS Code's own.
  registerCommand(context, SHOW_REFERENCES_COMMAND, async (uri: string, position: Position, locations: Location[]) => {
    const { protocol2CodeConverter: convert } = client;
    await vscode.commands.executeCommand(
      'editor.action.goToLocations',
      vscode.Uri.parse(uri),
      convert.asPosition(position),
      locations.map((l) => convert.asLocation(l)),
      'peek'
    );
  });
}

/**
 * Without arguments, as from the Command Palette, it uses the selection.
 *
 * @param {LanguageClient} client - The client that talks to the server.
 * @param {string} uri - The template, or undefined for the active editor.
 * @param {Range} range - What to extract, or undefined for the selection.
 * @returns {Promise<void>} When the include is created and opened, or the user cancelled.
 * @throws {Error} When the server gives no answer or VS Code refuses the edit.
 */
async function extractInclude(client: LanguageClient, uri?: string, range?: Range): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  // Fall back to the active editor, but only when it shows a template.
  const source = uri ?? (editor?.document.languageId === SILVERSTRIPE_LANGUAGE_ID ? editor.document.uri.toString() : null);
  const selected = range ?? (editor && client.code2ProtocolConverter.asRange(editor.selection));
  if (!source || !selected) {
    void vscode.window.showInformationMessage('Open a SilverStripe template and select what to extract.');
    return;
  }
  // Ask the server which folders to offer.
  const textDocument = { uri: source };
  const options = await client.sendRequest(ExtractOptionsRequest, { textDocument });
  if (!options) {
    return;
  }
  // Ask the user for a name, then for a folder. Cancelling either stops here.
  const name = await vscode.window.showInputBox({
    title: 'Extract to include',
    prompt: 'Name of the new include',
    /**
     * Rejects a name with a folder in it.
     *
     * @param {string} value - What is in the input box.
     * @returns {"Only the name. The folder comes from your settings." | undefined} The
     *   message to show, or undefined when the name is fine.
     */
    validateInput: (value) => (/[\\/]/.test(value) ? 'Only the name. The folder comes from your settings.' : undefined),
  });
  const directory = name?.trim() && (await chooseDirectory(options));
  if (!name || !directory) {
    return;
  }

  // The server works out the edit, and this side applies it.
  const result = await client.sendRequest(ExtractIncludeRequest, { textDocument, range: selected, name, directory });
  if (!result) {
    throw new Error('Could not extract the include. See Output > SilverStripe Language Tools.');
  }
  // Something the user can fix, such as a name that is taken.
  if ('error' in result) {
    void vscode.window.showErrorMessage(`SilverStripe: ${result.error}`);
    return;
  }
  // One edit creates the file and replaces the selection, so both happen or neither.
  if (!(await vscode.workspace.applyEdit(await client.protocol2CodeConverter.asWorkspaceEdit(result.edit)))) {
    throw new Error('VS Code could not apply the change. Nothing was extracted.');
  }
  await openInclude(vscode.Uri.parse(result.uri), result.openAfter);
}

/**
 * Lets the user pick a folder, unless the settings leave nothing to choose.
 *
 * @param {ExtractOptionsResult} options - The folders on offer, and whether to ask.
 * @returns {Promise<string | undefined>} The path of the folder, or undefined when
 *   cancelled or when there is none.
 * @throws {Error} When the list can't be shown.
 */
async function chooseDirectory({ directories, ask }: ExtractOptionsResult): Promise<string | undefined> {
  if (!ask) {
    return directories[0]?.path;
  }
  const picked = await vscode.window.showQuickPick(
    directories.map(({ label, path }) => ({ label, path })),
    { title: 'Extract to include', placeHolder: 'Folder for the new include' }
  );
  return picked?.path;
}

/**
 * Saved first: until then the include on disk is empty.
 *
 * @param {vscode.Uri} uri - The new include.
 * @param {OpenAfter} openAfter - Whether to show it, and where.
 * @returns {Promise<void>} When it is saved, and shown if wanted.
 * @throws {Error} When the file can't be opened.
 */
async function openInclude(uri: vscode.Uri, openAfter: OpenAfter): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  await document.save();
  if (openAfter !== 'no') {
    await vscode.window.showTextDocument(document, {
      viewColumn: openAfter === 'beside' ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
    });
  }
}
