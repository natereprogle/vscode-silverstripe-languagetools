/**
 * autoCloseBridge.ts
 *
 * Inserts the closing tag when the user types `>`.
 *
 * The server decides what to insert, if anything.  The client inserts it,
 * because placing the cursor needs `editor.insertSnippet`, which LSP lacks.
 *
 * This hooks the client's own `didChange` instead of listening to VS Code, so
 * that the server has the `>` before it is asked about it.
 */

import * as vscode from 'vscode';
import type { LanguageClient, Middleware } from 'vscode-languageclient/node';

import { SILVERSTRIPE_LANGUAGE_ID } from '../shared/constants';
import { AutoCloseTagRequest } from '../shared/protocol';
import { logError } from './logger';

const MAX_ATTEMPTS = 5;

export function createAutoCloseMiddleware(getClient: () => LanguageClient): Pick<Middleware, 'didChange'> {
  return {
    async didChange(event, next) {
      const typed = typedBracket(event);
      await next(event);
      if (typed) {
        // Not awaited: later edits must not wait for the answer.
        void insertCloser(getClient(), event.document, typed);
      }
    },
  };
}

/** Where the cursor goes when this change is a `>` typed at a single cursor. */
function typedBracket({ document, contentChanges }: vscode.TextDocumentChangeEvent): vscode.Position | null {
  const [change] = contentChanges;
  const editor = vscode.window.activeTextEditor;
  // PHP changes come through here too, and `DataList<Page>` is not a tag.
  return document.languageId === SILVERSTRIPE_LANGUAGE_ID &&
    contentChanges.length === 1 &&
    change.text === '>' &&
    change.rangeLength === 0 &&
    editor?.document === document &&
    editor.selections.length === 1
    ? change.range.start.translate(0, 1)
    : null;
}

async function insertCloser(
  client: LanguageClient,
  document: vscode.TextDocument,
  typed: vscode.Position
): Promise<void> {
  try {
    const { text } = document.lineAt(typed.line);
    const before = text.slice(0, typed.character);
    const after = text.slice(typed.character);
    const result = await client.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri: document.uri.toString() },
      position: { line: typed.line, character: typed.character },
    });
    for (let attempt = 0; result && attempt < MAX_ATTEMPTS; attempt += 1) {
      const editor = vscode.window.activeTextEditor;
      const line = document.lineAt(typed.line).text;
      if (editor?.document !== document || !line.startsWith(before) || !line.slice(before.length).endsWith(after)) {
        return;
      }
      // The closer goes after anything typed in the meantime.  This works from
      // the text because the reported cursor can lag behind it.
      const cursor = typed.with({ character: line.length - after.length });
      const inserted = await editor.insertSnippet(new vscode.SnippetString(result.snippet), cursor, {
        undoStopBefore: false,
        undoStopAfter: false,
      });
      if (inserted) {
        return;
      }
      // VS Code refuses when another key arrived first.
    }
  } catch (error) {
    logError('Could not close the tag.', error, { uri: document.uri.toString() });
  }
}
