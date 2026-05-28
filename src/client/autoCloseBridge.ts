/**
 * autoCloseBridge.ts
 *
 * Implements the only "language" feature whose response lives client-
 * side: closing-tag insertion when the user types `>`.
 *
 * Why is this split?
 *
 *   • The DECISION (which closer to insert, or whether to insert at all)
 *     depends on context the server already understands — embedded
 *     language mode, void-element exclusions, "is there already a
 *     closer right after the cursor", etc.  We don't want that logic
 *     duplicated.
 *
 *   • The EDIT itself must happen through `editor.insertSnippet`,
 *     which is a VS Code-only API — the LSP has no equivalent that
 *     produces tab-stop-aware snippet text.
 *
 * The bridge listens to `workspace.onDidChangeTextDocument`, filters to
 * the case where a single character `>` was just typed, then:
 *
 *   1. Resolves the resulting cursor offset.
 *   2. Sends `silverstripe/autoCloseTag` to the server with the URI,
 *      that offset, and the resolved auto-close settings.
 *   3. If the server returns a snippet, calls `editor.insertSnippet`
 *      with `undoStopBefore/After: false` so the closer merges into
 *      the same undo transaction as the triggering keystroke.
 *
 * The `pendingDocuments` Set short-circuits the next change event so
 * the snippet's own insertion doesn't recursively re-trigger the
 * bridge.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';

import { logError } from './logger';
import {
  AutoCloseTagRequest,
  type AutoCloseTagSettings,
} from '../shared/protocol';
import { SILVERSTRIPE_LANGUAGE_ID } from '../shared/constants';

type SettingMode = 'enabled' | 'disabled' | 'inherit';

export function registerAutoCloseBridge(
  context: vscode.ExtensionContext,
  client: LanguageClient
): void {
  // `pendingDocuments` defends against the snippet insertion re-firing the
  // change event for the same document we just edited.
  const pendingDocuments = new Set<string>();

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(async (event) => {
      try {
        const documentKey = event.document.uri.toString();
        if (pendingDocuments.has(documentKey)) {
          pendingDocuments.delete(documentKey);
          return;
        }
        if (
          event.document.languageId !== SILVERSTRIPE_LANGUAGE_ID ||
          event.contentChanges.length !== 1
        ) {
          return;
        }

        const editor = vscode.window.activeTextEditor;
        if (!editor || editor.document.uri.toString() !== documentKey) {
          return;
        }
        if (editor.selections.length !== 1 || !editor.selection.isEmpty) {
          return;
        }

        const change = event.contentChanges[0];
        if (change.text !== '>' || change.rangeLength !== 0) {
          return;
        }

        const insertionOffset = change.rangeOffset + change.text.length;
        const currentOffset = event.document.offsetAt(editor.selection.active);
        if (currentOffset < change.rangeOffset || currentOffset > insertionOffset) {
          return;
        }

        const settings = resolveAutoCloseSettings(event.document.uri);
        const requestPosition = event.document.positionAt(insertionOffset);
        const result = await client.sendRequest(AutoCloseTagRequest, {
          textDocument: { uri: event.document.uri.toString() },
          position: { line: requestPosition.line, character: requestPosition.character },
          settings,
        });

        if (!result) {
          return;
        }

        pendingDocuments.add(documentKey);
        await editor.insertSnippet(
          new vscode.SnippetString(result.snippet),
          new vscode.Position(result.insertPosition.line, result.insertPosition.character),
          { undoStopBefore: false, undoStopAfter: false }
        );
      } catch (error) {
        logError('Auto-close bridge failed.', error, {
          uri: event.document.uri.toString(),
        });
      }
    })
  );
}

function resolveAutoCloseSettings(resource: vscode.Uri): AutoCloseTagSettings {
  const ss = vscode.workspace.getConfiguration('silverstripe', resource);
  const html = vscode.workspace.getConfiguration('html', resource);
  const htmlAutoClose = html.get<boolean>('autoClosingTags', true);

  const htmlMode = ss.get<SettingMode>('autoClose.htmlTags', 'inherit');
  const ssMode = ss.get<SettingMode>('autoClose.silverstripeTags', 'inherit');

  const htmlResolved = resolveMode(htmlMode, htmlAutoClose);
  return {
    html: htmlResolved,
    silverstripe: resolveMode(ssMode, htmlResolved),
  };
}

function resolveMode(mode: SettingMode | undefined, parent: boolean): boolean {
  switch (mode) {
    case 'enabled':
      return true;
    case 'disabled':
      return false;
    case 'inherit':
    case undefined:
      return parent;
  }
}
