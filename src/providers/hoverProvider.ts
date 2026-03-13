import * as vscode from 'vscode';
import { buildVirtualDocumentContent, getLanguageModeAtOffset } from '../embedded/regions';
import {
  getEmbeddedHoverLanguage,
  type EmbeddedHoverLanguage,
} from './embeddedHover';
import {
  findSilverStripeTagDefinition,
  isSilverStripeVariableReference,
} from './silverstripeLanguage';
import { logDebug, logError } from '../logger';

const SILVERSTRIPE_VARIABLE_RE =
  /\$[A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*(?:\([^)]*\))?))*(?:\([^)]*\))?/;
const EMBEDDED_HOVER_SCHEME = 'silverstripe-embedded-hover';

/**
 * Register the hover documentation provider for `silverstripe` documents.
 *
 * @param context - The VS Code extension context; disposables are pushed onto
 *   `context.subscriptions` for automatic cleanup.
 *
 * @remarks
 * For SilverStripe-mode positions (inside `<% %>` blocks), the provider uses
 * `document.getWordRangeAtPosition` with a custom regex to correctly identify
 * full variable expressions (e.g. `$Page.Title`) or keyword tokens.  The default
 * VS Code word-boundary rules would split on `.`, so passing a custom regex is
 * necessary to get the full variable span.
 */
export function registerHoverSupport(context: vscode.ExtensionContext): void {
  const embeddedHoverDocuments = new HoverVirtualContentProvider();

  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      EMBEDDED_HOVER_SCHEME,
      embeddedHoverDocuments
    ),
    vscode.languages.registerHoverProvider(
      { language: 'silverstripe' },
      {
        async provideHover(document, position) {
          try {
            const source = document.getText();
            const offset = document.offsetAt(position);
            const mode = getLanguageModeAtOffset(source, offset);
            const embeddedHoverLanguage = getEmbeddedHoverLanguage(mode);
            logDebug('Hover request received.', {
              filePath: document.uri.fsPath,
              line: position.line,
              character: position.character,
              mode,
            });

            if (embeddedHoverLanguage) {
              logDebug('Delegating hover request to embedded language provider.', {
                filePath: document.uri.fsPath,
                language: embeddedHoverLanguage.mode,
              });
              return provideEmbeddedHover(
                document,
                position,
                embeddedHoverDocuments,
                embeddedHoverLanguage
              );
            }

            if (mode !== 'silverstripe') {
              return undefined;
            }

            const variableRange = document.getWordRangeAtPosition(
              position,
              SILVERSTRIPE_VARIABLE_RE
            );

            if (variableRange) {
              const token = document.getText(variableRange);
              if (isSilverStripeVariableReference(token)) {
                return new vscode.Hover(buildVariableHover(token), variableRange);
              }
            }

            const keywordRange = document.getWordRangeAtPosition(
              position,
              /[A-Za-z_][A-Za-z0-9_]*/
            );
            if (!keywordRange) {
              logDebug('No hover token found at current position.', {
                filePath: document.uri.fsPath,
              });
              return undefined;
            }

            const keyword = document.getText(keywordRange);
            const definition = findSilverStripeTagDefinition(keyword);
            if (!definition) {
              logDebug('No SilverStripe keyword hover definition found.', {
                filePath: document.uri.fsPath,
                keyword,
              });
              return undefined;
            }

            logDebug('Returning SilverStripe keyword hover.', {
              filePath: document.uri.fsPath,
              keyword,
            });
            return new vscode.Hover(buildTagHover(definition), keywordRange);
          } catch (error) {
            logError('Hover provider failed.', error, {
              filePath: document.uri.fsPath,
              line: position.line,
              character: position.character,
            });
            return undefined;
          }
        },
      }
    )
  );
}

/**
 * A persistent `TextDocumentContentProvider` for hover virtual documents.
 *
 * @remarks
 * Unlike the completion provider which creates a new versioned URI on every
 * keystroke, the hover provider reuses a *stable* URI for each source file +
 * language combination.  This avoids accumulating large numbers of open virtual
 * documents in VS Code's workspace.
 *
 * The refresh-on-hover pattern works as follows:
 * 1. {@link refresh} fires `onDidChange` for the stable URI before each hover
 *    request.  VS Code then calls `provideTextDocumentContent` on the next read.
 * 2. `provideTextDocumentContent` fetches the *current* source document and
 *    rebuilds the masked content fresh, so hovers always reflect the latest file
 *    state even though the URI itself never changes.
 */
class HoverVirtualContentProvider implements vscode.TextDocumentContentProvider {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();

  readonly onDidChange = this.onDidChangeEmitter.event;

  /**
   * Build a stable virtual URI for the given source file and embedded language.
   * Strips the source file extension and replaces it with the embedded language
   * extension so VS Code can infer the language from the URI path.
   *
   * @param sourceUri - The URI of the real `.ss` source document.
   * @param language  - The embedded language metadata.
   * @returns A stable URI under `EMBEDDED_HOVER_SCHEME`.
   */
  getUri(sourceUri: vscode.Uri, language: EmbeddedHoverLanguage): vscode.Uri {
    const basePath = sourceUri.path.replace(/\.[^/.]+$/, '') || sourceUri.path;
    const normalizedPath = `${basePath}${language.extension}`;

    return vscode.Uri.from({
      scheme: EMBEDDED_HOVER_SCHEME,
      authority: sourceUri.authority,
      path: normalizedPath,
      query: `source=${encodeURIComponent(sourceUri.toString())}&language=${language.mode}`,
    });
  }

  /**
   * Signal to VS Code that the content for this virtual URI has changed, then
   * return the URI so the caller can open the document immediately.
   *
   * @param sourceUri - The real `.ss` source document URI.
   * @param language  - The embedded language for this virtual document.
   * @returns The virtual URI that VS Code will read fresh content from.
   */
  refresh(sourceUri: vscode.Uri, language: EmbeddedHoverLanguage): vscode.Uri {
    const virtualUri = this.getUri(sourceUri, language);
    this.onDidChangeEmitter.fire(virtualUri);
    return virtualUri;
  }

  /**
   * Called by VS Code when it needs to read content for one of our virtual URIs.
   * Fetches the current state of the real source document and builds fresh masked
   * content so the embedded language server always sees the latest file state.
   *
   * @param uri - The virtual URI (contains `source` and `language` in its query string).
   * @returns The masked virtual document content string.
   */
  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const { language, sourceUri } = getEmbeddedDocumentRequest(uri);
    const sourceDocument = await vscode.workspace.openTextDocument(sourceUri);

    return buildVirtualDocumentContent(sourceDocument.getText(), language);
  }
}

/**
 * Run VS Code's built-in hover provider against the virtual embedded document
 * and return the combined result.
 *
 * @param document              - The real `.ss` document (provides URI and position context).
 * @param position              - The cursor position in the real document.
 * @param embeddedHoverDocuments - The virtual content provider to refresh.
 * @param language              - The embedded language metadata.
 * @returns A merged {@link vscode.Hover}, or `undefined` if no hover is available.
 *
 * @remarks
 * **`setTextDocumentLanguage`:** When VS Code opens a virtual document for the
 * first time it may not know what language to associate with it, even if the URI
 * has the right extension.  Calling `setTextDocumentLanguage` explicitly ensures
 * the correct language server (HTML/CSS/JS) activates for the document and
 * provides hover information.  Subsequent opens of the same URI skip this step
 * because the language is already set.
 */
async function provideEmbeddedHover(
  document: vscode.TextDocument,
  position: vscode.Position,
  embeddedHoverDocuments: HoverVirtualContentProvider,
  language: EmbeddedHoverLanguage
): Promise<vscode.Hover | undefined> {
  const virtualUri = embeddedHoverDocuments.refresh(document.uri, language);
  let virtualDocument = await vscode.workspace.openTextDocument(virtualUri);
  if (virtualDocument.languageId !== language.languageId) {
    virtualDocument = await vscode.languages.setTextDocumentLanguage(
      virtualDocument,
      language.languageId
    );
  }

  const hovers =
    await vscode.commands.executeCommand<vscode.Hover[] | undefined>(
      'vscode.executeHoverProvider',
      virtualDocument.uri,
      position
    );

  logDebug('Embedded hover provider returned results.', {
    filePath: document.uri.fsPath,
    language: language.mode,
    hoverCount: hovers?.length ?? 0,
  });

  return combineHovers(hovers);
}

/**
 * Decode the embedded language request encoded in a virtual hover URI's query string.
 *
 * @param uri - A URI created by {@link HoverVirtualContentProvider.getUri}; its
 *   query string contains `source` (URL-encoded real document URI) and `language`.
 * @returns The resolved source URI and embedded language mode.
 * @throws If `source` is missing or `language` is not a known embedded language.
 *
 * @remarks
 * The query string approach lets us embed metadata in the URI itself without a
 * separate lookup table, which means the provider stays stateless — it can
 * reconstruct everything it needs from the URI alone.
 */
function getEmbeddedDocumentRequest(uri: vscode.Uri): {
  language: 'html' | 'css' | 'javascript';
  sourceUri: vscode.Uri;
} {
  const params = new URLSearchParams(uri.query);
  const source = params.get('source');
  const language = params.get('language');
  if (!source) {
    throw new Error(`Missing source URI for ${uri.toString()}`);
  }
  if (language !== 'html' && language !== 'css' && language !== 'javascript') {
    throw new Error(`Missing embedded language for ${uri.toString()}`);
  }

  return {
    language,
    sourceUri: vscode.Uri.parse(decodeURIComponent(source)),
  };
}

/**
 * Merge an array of hover results from multiple language servers into one.
 *
 * @param hovers - The hover results returned by `vscode.executeHoverProvider`.
 * @returns A single {@link vscode.Hover} combining all content, or `undefined`
 *   if the array is empty.
 *
 * @remarks
 * Multiple language servers (e.g. both the HTML server and a CSS server inside
 * a `<style>` block) may each return a hover result for the same position.
 * Merging them into one response ensures the user sees all relevant documentation
 * in a single hover panel rather than only the first result.
 */
function combineHovers(
  hovers: readonly vscode.Hover[] | undefined
): vscode.Hover | undefined {
  if (!hovers || hovers.length === 0) {
    return undefined;
  }

  if (hovers.length === 1) {
    return hovers[0];
  }

  const contents = hovers.flatMap((hover) => hover.contents);
  const range = hovers.find((hover) => hover.range)?.range;

  return new vscode.Hover(contents, range);
}

function buildTagHover(
  definition: NonNullable<ReturnType<typeof findSilverStripeTagDefinition>>
): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString(undefined, true);
  markdown.appendMarkdown(`**${definition.keyword}**  \n${definition.detail}\n\n`);
  markdown.appendMarkdown(`${definition.documentation}\n`);
  markdown.isTrusted = false;

  return markdown;
}

function buildVariableHover(token: string): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString(undefined, true);
  markdown.appendCodeblock(token, 'silverstripe');
  markdown.appendMarkdown(
    'SilverStripe template variable reference. Variables resolve against the current scope and may chain property or method access.'
  );
  markdown.isTrusted = false;

  return markdown;
}
