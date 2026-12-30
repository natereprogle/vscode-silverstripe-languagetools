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

/** The URI scheme of the virtual documents. */
const SCHEME = 'silverstripe-script';
/** How long to wait for VS Code to take over new text in a virtual document. */
const UPDATE_TIMEOUT_MS = 1000;

/**
 * Middleware for the language client that asks VS Code first and the server second.
 *
 * @param {vscode.ExtensionContext} context - The extension's context, which removes the
 *   listeners on deactivation.
 * @param {() => LanguageClient} getClient - Gives the language client. A function,
 *   because the client does not exist yet when its middleware is created.
 * @returns {Middleware} The hooks for completion, hover and signature help.
 */
export function createScriptMiddleware(
  context: vscode.ExtensionContext,
  getClient: () => LanguageClient
): Middleware {
  /** Text of each virtual document, by its URI. */
  const contents = new Map<string, string>();
  const changed = new vscode.EventEmitter<vscode.Uri>();

  // Serve the virtual documents, and forget one when its template is closed.
  context.subscriptions.push(
    changed,
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
      onDidChange: changed.event,
      /**
       * Called by VS Code to load a virtual document.
       *
       * @param {vscode.Uri} uri - The virtual document.
       * @returns {string} Its text, or empty when it is not known.
       */
      provideTextDocumentContent: (uri) => contents.get(uri.toString()) ?? '',
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      contents.delete(scriptUri(document.uri).toString());
    })
  );

  /**
   * The up-to-date script document, or null when SilverStripe should answer.
   *
   * @param {vscode.TextDocument} document - The template.
   * @param {vscode.Position} position - Where the cursor is.
   * @param {EmbeddedScriptParams['feature']} feature - What is being asked for, as
   *   SilverStripe may have an answer for one and not another.
   * @returns {Promise<vscode.Uri | null>} The virtual document's URI, or null.
   * @throws {Error} When the server can't be asked or the document can't be opened.
   */
  async function scriptAt(
    document: vscode.TextDocument,
    position: vscode.Position,
    feature: EmbeddedScriptParams['feature']
  ): Promise<vscode.Uri | null> {
    // The server answers with the blanked text, or null to keep the question for itself.
    const text = await getClient().sendRequest(EmbeddedScriptRequest, {
      textDocument: { uri: document.uri.toString() },
      position: { line: position.line, character: position.character },
      feature,
    });
    if (text === null) {
      return null;
    }
    // Store the text first, as opening the document reads it.
    const uri = scriptUri(document.uri);
    contents.set(uri.toString(), text);
    const script = await vscode.workspace.openTextDocument(uri);
    // Already open with older text.  Wait for VS Code to load the new text, but not for
    // longer than the timeout.
    if (!sameText(script, text)) {
      await new Promise<void>((resolve) => {
        /**
         * Stops waiting, whether the text arrived or time ran out.
         *
         * @returns {void} Nothing.
         */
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
        // Tells VS Code to load the text again, now that both ways to finish are ready.
        changed.fire(uri);
      });
    }
    return uri;
  }

  /**
   * Ask VS Code; null means there was no answer and the server should try.
   *
   * @param {vscode.TextDocument} document - The template.
   * @param {vscode.Position} position - Where the cursor is.
   * @param {EmbeddedScriptParams['feature']} feature - What is being asked for.
   * @param {string} command - The VS Code command that asks all providers for it.
   * @param {string} trigger - The character that was typed, if that is what caused this.
   * @returns {Promise<T | null>} The answer, or null. Failures are logged and give null
   *   as well.
   */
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
    /**
     * Completions from VS Code's JavaScript support, else from the server.
     *
     * @param {vscode.TextDocument} document - The template.
     * @param {vscode.Position} position - Where the cursor is.
     * @param {vscode.CompletionContext} completion - How completion was started.
     * @param {vscode.CancellationToken} token - Tells when the answer is no longer
     *   wanted.
     * @param {ProvideCompletionItemsSignature} next - Asks the server.
     * @returns {Promise<vscode.CompletionItem[] | vscode.CompletionList<vscode.CompletionItem> | null | undefined>}
     *   The completions.
     * @throws {Error} When the server's own request fails.
     */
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

    /**
     * A hover from VS Code's JavaScript support, else from the server.
     *
     * @param {vscode.TextDocument} document - The template.
     * @param {vscode.Position} position - Where the mouse is.
     * @param {vscode.CancellationToken} token - Tells when the answer is no longer
     *   wanted.
     * @param {ProvideHoverSignature} next - Asks the server.
     * @returns {Promise<vscode.Hover | null | undefined>} The hover, with the texts of
     *   all providers in one.
     * @throws {Error} When the server's own request fails.
     */
    async provideHover(document, position, token, next) {
      const hovers = await ask<vscode.Hover[]>(document, position, 'hover', 'vscode.executeHoverProvider');
      return hovers?.length
        ? new vscode.Hover(hovers.flatMap((h) => h.contents), hovers[0].range)
        : next(document, position, token);
    },

    /**
     * Parameters from VS Code's JavaScript support, else from the server.
     *
     * @param {vscode.TextDocument} document - The template.
     * @param {vscode.Position} position - Where the cursor is.
     * @param {vscode.SignatureHelpContext} signature - How signature help was started.
     * @param {vscode.CancellationToken} token - Tells when the answer is no longer
     *   wanted.
     * @param {ProvideSignatureHelpSignature} next - Asks the server.
     * @returns {Promise<vscode.SignatureHelp | null | undefined>} The signatures.
     * @throws {Error} When the server's own request fails.
     */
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

/**
 * The `.js` ending is what makes VS Code treat it as JavaScript.
 *
 * @param {vscode.Uri} source - The template's URI.
 * @returns {vscode.Uri} The URI of its virtual document.
 */
function scriptUri(source: vscode.Uri): vscode.Uri {
  return source.with({ scheme: SCHEME, path: `${source.path}.js` });
}

/**
 * VS Code may change the line endings of a document it opens.
 *
 * @param {vscode.TextDocument} document - An open document.
 * @param {string} text - The text it should have.
 * @returns {boolean} Whether they are equal apart from line endings.
 */
function sameText(document: vscode.TextDocument, text: string): boolean {
  return document.getText().replace(/\r\n/g, '\n') === text.replace(/\r\n/g, '\n');
}
