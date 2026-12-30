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

/** How often to try the insertion while the user keeps typing. */
const MAX_ATTEMPTS = 5;

/**
 * Middleware that asks for a closing tag after each `>` that was typed.
 *
 * @param {() => LanguageClient} getClient - Gives the language client. A function,
 *   because the client does not exist yet when its middleware is created.
 * @returns {Pick<Middleware, 'didChange'>} The `didChange` hook, to be merged into the
 *   client's middleware.
 */
export function createAutoCloseMiddleware(getClient: () => LanguageClient): Pick<Middleware, 'didChange'> {
  return {
    /**
     * Passes the change on to the server, then asks what to insert.
     *
     * @param {vscode.TextDocumentChangeEvent} event - The change VS Code reported.
     * @param {(data: vscode.TextDocumentChangeEvent) => Promise<void>} next - Sends the
     *   change to the server.
     * @returns {Promise<void>} When the server has the change. The closing tag may come
     *   later.
     * @throws {Error} When the change can't be sent to the server.
     */
    async didChange(event, next) {
      // Looked at before waiting, while the editor still is as this change left it.
      const typed = typedBracket(event);
      await next(event);
      if (typed) {
        // Not awaited: later edits must not wait for the answer.
        void insertCloser(getClient(), event.document, typed);
      }
    },
  };
}

/**
 * Where the cursor goes when this change is a `>` typed at a single cursor.
 *
 * @param {vscode.TextDocumentChangeEvent} event - The change, of which the document and
 *   its edits are used.
 * @returns {vscode.Position | null} The position after the `>`, or null when nothing
 *   should be closed.
 */
function typedBracket({ document, contentChanges }: vscode.TextDocumentChangeEvent): vscode.Position | null {
  const [change] = contentChanges;
  const editor = vscode.window.activeTextEditor;
  // PHP changes come through here too, and `DataList<Page>` is not a tag.
  // One edit that adds a `>`, replaces nothing, and is at the only cursor.
  return document.languageId === SILVERSTRIPE_LANGUAGE_ID &&
    contentChanges.length === 1 &&
    change.text === '>' &&
    change.rangeLength === 0 &&
    editor?.document === document &&
    editor.selections.length === 1
    ? change.range.start.translate(0, 1)
    : null;
}

/**
 * Asks the server what closes the tag, and inserts it as a snippet. Failures are logged,
 * because the user did not ask for anything that could be reported as failed.
 *
 * @param {LanguageClient} client - The client to ask the server with.
 * @param {vscode.TextDocument} document - The document that was typed in.
 * @param {vscode.Position} typed - The position just after the `>`.
 * @returns {Promise<void>} When the closer is inserted, or there turned out to be none.
 */
async function insertCloser(
  client: LanguageClient,
  document: vscode.TextDocument,
  typed: vscode.Position
): Promise<void> {
  try {
    // Remember what surrounds the `>`, to recognise the place after more typing.
    const { text } = document.lineAt(typed.line);
    const before = text.slice(0, typed.character);
    const after = text.slice(typed.character);
    // The answer is null when there is nothing to close.
    const result = await client.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri: document.uri.toString() },
      position: { line: typed.line, character: typed.character },
    });
    // Each attempt looks at the line again, as it may have changed since the last one.
    for (let attempt = 0; result && attempt < MAX_ATTEMPTS; attempt += 1) {
      const editor = vscode.window.activeTextEditor;
      const line = document.lineAt(typed.line).text;
      // Give up when the user switched editors or changed the text around the tag.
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
