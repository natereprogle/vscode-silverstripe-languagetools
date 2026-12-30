/**
 * surround.ts — inserts the blocks that "Surround With" offers.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import type { Range } from 'vscode-languageserver-protocol';

import { SURROUND_COMMAND } from '../shared/protocol';
import { registerCommand } from './commands';

export function registerSurround(context: vscode.ExtensionContext, client: LanguageClient): void {
  registerCommand(context, SURROUND_COMMAND, async (uri?: string, range?: Range, parts?: string[]) => {
    if (!uri || !range || !parts) {
      // From the Command Palette: let VS Code list the choices.
      await vscode.commands.executeCommand('editor.action.codeAction', { kind: 'refactor.surround', apply: 'never' });
      return;
    }
    const editor = await vscode.window.showTextDocument(vscode.Uri.parse(uri));
    const { insertSpaces, indentSize, tabSize } = editor.options;
    const width = Number(indentSize) || Number(tabSize) || 4;
    const snippet = new vscode.SnippetString(parts.join(insertSpaces ? ' '.repeat(width) : '\t'));
    await editor.insertSnippet(snippet, client.protocol2CodeConverter.asRange(range), {
      undoStopBefore: true,
      undoStopAfter: true,
      keepWhitespace: true,
    });
  });
}
