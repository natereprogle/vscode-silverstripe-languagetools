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

export function registerRelated(context: vscode.ExtensionContext, client: LanguageClient): void {
  /** File → the file this command last left to get there. */
  const cameFrom = new Map<string, string>();
  registerCommand(context, 'silverstripe.goToRelated', () => goToRelated(client, cameFrom));
}

async function goToRelated(client: LanguageClient, cameFrom: Map<string, string>): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const language = editor?.document.languageId;
  if (!editor || (language !== SILVERSTRIPE_LANGUAGE_ID && language !== 'php')) {
    void vscode.window.showInformationMessage('Open a SilverStripe template or a PHP class first.');
    return;
  }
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
  const isPrevious = (f: RelatedFile): boolean => vscode.Uri.parse(f.uri).toString() === previous;
  const sorted = [...files].sort((a, b) => Number(isPrevious(b)) - Number(isPrevious(a)));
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
  cameFrom.set(uri.toString(), from);
  // Without a position, VS Code restores where the user was.
  const position =
    chosen.position && !isPrevious(chosen) ? client.protocol2CodeConverter.asPosition(chosen.position) : undefined;
  await vscode.window.showTextDocument(uri, position && { selection: new vscode.Range(position, position) });
}
