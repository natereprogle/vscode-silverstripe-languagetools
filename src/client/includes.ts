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
import { logError } from './logger';

export function registerIncludes(context: vscode.ExtensionContext, client: LanguageClient): void {
  const register = <A extends unknown[]>(command: string, run: (...args: A) => Promise<unknown>): void => {
    context.subscriptions.push(
      vscode.commands.registerCommand(command, async (...args: A) => {
        try {
          await run(...args);
        } catch (error) {
          logError(`${command} failed.`, error);
          void vscode.window.showErrorMessage(
            `SilverStripe: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      })
    );
  };

  register(EXTRACT_INCLUDE_COMMAND, (uri?: string, range?: Range) => extractInclude(client, uri, range));
  register(OPEN_INCLUDE_COMMAND, (uri: string, openAfter: OpenAfter) => openInclude(vscode.Uri.parse(uri), openAfter));
  register(SHOW_REFERENCES_COMMAND, async (uri: string, position: Position, locations: Location[]) => {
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

/** Without arguments, as from the Command Palette, it uses the selection. */
async function extractInclude(client: LanguageClient, uri?: string, range?: Range): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const source = uri ?? (editor?.document.languageId === SILVERSTRIPE_LANGUAGE_ID ? editor.document.uri.toString() : null);
  const selected = range ?? (editor && client.code2ProtocolConverter.asRange(editor.selection));
  if (!source || !selected) {
    void vscode.window.showInformationMessage('Open a SilverStripe template and select what to extract.');
    return;
  }
  const textDocument = { uri: source };
  const options = await client.sendRequest(ExtractOptionsRequest, { textDocument });
  if (!options) {
    return;
  }
  const name = await vscode.window.showInputBox({
    title: 'Extract to include',
    prompt: 'Name of the new include',
    validateInput: (value) => (/[\\/]/.test(value) ? 'Only the name. The folder comes from your settings.' : undefined),
  });
  const directory = name?.trim() && (await chooseDirectory(options));
  if (!name || !directory) {
    return;
  }

  const result = await client.sendRequest(ExtractIncludeRequest, { textDocument, range: selected, name, directory });
  if (!result) {
    throw new Error('Could not extract the include. See Output > SilverStripe Language Tools.');
  }
  if ('error' in result) {
    void vscode.window.showErrorMessage(`SilverStripe: ${result.error}`);
    return;
  }
  if (!(await vscode.workspace.applyEdit(await client.protocol2CodeConverter.asWorkspaceEdit(result.edit)))) {
    throw new Error('VS Code could not apply the change. Nothing was extracted.');
  }
  await openInclude(vscode.Uri.parse(result.uri), result.openAfter);
}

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

/** Saved first: until then the include on disk is empty. */
async function openInclude(uri: vscode.Uri, openAfter: OpenAfter): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  await document.save();
  if (openAfter !== 'no') {
    await vscode.window.showTextDocument(document, {
      viewColumn: openAfter === 'beside' ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
    });
  }
}
