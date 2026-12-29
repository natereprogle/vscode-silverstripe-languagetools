/**
 * embeddedScript.ts
 *
 * Lets VS Code's own JavaScript support answer inside `<script>`.
 *
 * The server decides whether a position is JavaScript, and returns the template
 * with everything else blanked out so that positions still match.  That text is
 * served as a virtual `.js` document, which VS Code's TypeScript extension
 * handles like any other.  When it has nothing to offer, the server's own
 * keyword list is used.
 *
 * A virtual document is not part of any project on disk, so `jsconfig.json`
 * does not apply to it.
 */

import * as vscode from 'vscode';
import type { LanguageClient, Middleware } from 'vscode-languageclient/node';

import { EmbeddedScriptRequest, type EmbeddedScriptParams } from '../shared/protocol';
import { logError } from './logger';

const SCHEME = 'silverstripe-script';
const UPDATE_TIMEOUT_MS = 1000;

export function createScriptMiddleware(
  context: vscode.ExtensionContext,
  getClient: () => LanguageClient
): Middleware {
  const contents = new Map<string, string>();
  const changed = new vscode.EventEmitter<vscode.Uri>();

  context.subscriptions.push(
    changed,
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
      onDidChange: changed.event,
      provideTextDocumentContent: (uri) => contents.get(uri.toString()) ?? '',
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      contents.delete(scriptUri(document.uri).toString());
    })
  );

  /** The up-to-date script document, or null when SilverStripe should answer. */
  async function scriptAt(
    document: vscode.TextDocument,
    position: vscode.Position,
    feature: EmbeddedScriptParams['feature']
  ): Promise<vscode.Uri | null> {
    const text = await getClient().sendRequest(EmbeddedScriptRequest, {
      textDocument: { uri: document.uri.toString() },
      position: { line: position.line, character: position.character },
      feature,
    });
    if (text === null) {
      return null;
    }
    const uri = scriptUri(document.uri);
    contents.set(uri.toString(), text);
    const script = await vscode.workspace.openTextDocument(uri);
    if (!sameText(script, text)) {
      await new Promise<void>((resolve) => {
        const finish = (): void => {
          clearTimeout(timer);
          listener.dispose();
          resolve();
        };
        const timer = setTimeout(finish, UPDATE_TIMEOUT_MS);
        const listener = vscode.workspace.onDidChangeTextDocument((event) => {
          if (event.document === script && sameText(script, text)) {
            finish();
          }
        });
        changed.fire(uri);
      });
    }
    return uri;
  }

  /** Ask VS Code; null means there was no answer and the server should try. */
  async function ask<T>(
    document: vscode.TextDocument,
    position: vscode.Position,
    feature: EmbeddedScriptParams['feature'],
    command: string,
    trigger?: string
  ): Promise<T | null> {
    try {
      const uri = await scriptAt(document, position, feature);
      return uri && ((await vscode.commands.executeCommand<T>(command, uri, position, trigger)) ?? null);
    } catch (error) {
      logError('Could not use the JavaScript language features.', error);
      return null;
    }
  }

  return {
    async provideCompletionItem(document, position, completion, token, next) {
      const list = await ask<vscode.CompletionList>(
        document,
        position,
        'completion',
        'vscode.executeCompletionItemProvider',
        completion.triggerCharacter
      );
      // Extra edits, such as added imports, would land outside the script.
      const items = list?.items.filter((item) => !item.additionalTextEdits?.length) ?? [];
      if (items.length === 0) {
        return next(document, position, completion, token);
      }
      for (const item of items) {
        item.command = undefined; // It would act on the virtual document.
      }
      return new vscode.CompletionList(items, list!.isIncomplete);
    },

    async provideHover(document, position, token, next) {
      const hovers = await ask<vscode.Hover[]>(document, position, 'hover', 'vscode.executeHoverProvider');
      return hovers?.length
        ? new vscode.Hover(hovers.flatMap((h) => h.contents), hovers[0].range)
        : next(document, position, token);
    },

    async provideSignatureHelp(document, position, signature, token, next) {
      const help = await ask<vscode.SignatureHelp>(
        document,
        position,
        'signature',
        'vscode.executeSignatureHelpProvider',
        signature.triggerCharacter
      );
      return help?.signatures.length ? help : next(document, position, signature, token);
    },
  };
}

function scriptUri(source: vscode.Uri): vscode.Uri {
  return source.with({ scheme: SCHEME, path: `${source.path}.js` });
}

/** VS Code may change the line endings of a document it opens. */
function sameText(document: vscode.TextDocument, text: string): boolean {
  return document.getText().replace(/\r\n/g, '\n') === text.replace(/\r\n/g, '\n');
}
