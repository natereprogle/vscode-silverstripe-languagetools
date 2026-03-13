import * as vscode from 'vscode';
import {
  buildVirtualDocumentContent,
  getLanguageModeAtOffset,
  getSilverStripeBlockPrefix,
} from '../embedded/regions';
import { SILVERSTRIPE_TAG_DEFINITIONS } from './silverstripeLanguage';
import { logDebug, logError } from '../logger';

/**
 * Custom URI scheme for virtual documents served to VS Code's embedded language
 * completion engine.  Using a custom scheme lets us register a
 * `TextDocumentContentProvider` that VS Code calls when it needs to read one of
 * these fake documents, without conflicting with real file URIs.
 */
const EMBEDDED_CONTENT_SCHEME = 'silverstripe-embedded-content';

/**
 * Characters that should trigger the completion provider.  VS Code only activates
 * a completion provider when the user types one of these characters (or explicitly
 * invokes Ctrl+Space), so every character that could start a meaningful completion
 * context must be listed here.
 */
const COMPLETION_TRIGGER_CHARACTERS = [
  '<',
  '%',
  '/',
  ' ',
  '=',
  '"',
  "'",
  ':',
  '.',
  '#',
  '@',
  '$',
  '-',
  '`',
];

type HostLanguageMode = 'html' | 'css' | 'javascript';

/**
 * A VS Code `TextDocumentContentProvider` that serves virtual document content
 * for embedded HTML/CSS/JS completion requests.
 *
 * @remarks
 * The `TextDocumentContentProvider` pattern is how VS Code extensions expose
 * read-only "virtual" documents under a custom URI scheme:
 *
 * 1. **`provideTextDocumentContent`** - VS Code calls this whenever it needs to
 *    read the content of a URI with our custom scheme.  We return the previously
 *    stored masked content for that URI.
 *
 * 2. **`onDidChange`** - An event VS Code listens to.  When we fire it for a URI,
 *    VS Code invalidates its cached content and calls `provideTextDocumentContent`
 *    again on the next read.  This ensures the embedded language servers always
 *    see up-to-date content as the user types.
 *
 * 3. **`update`** - Our own method: stores new content and immediately fires
 *    `onDidChange` so VS Code refreshes its cache.
 */
export class CompletionVirtualContentProvider
  implements vscode.TextDocumentContentProvider
{
  private readonly contents = new Map<string, string>();
  private readonly didChangeEmitter = new vscode.EventEmitter<vscode.Uri>();

  readonly onDidChange = this.didChangeEmitter.event;

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? '';
  }

  update(uri: vscode.Uri, content: string): void {
    this.contents.set(uri.toString(), content);
    this.didChangeEmitter.fire(uri);
  }
}

/**
 * Register the completion item provider for `silverstripe` documents.
 *
 * @param context - The VS Code extension context; disposables are pushed onto
 *   `context.subscriptions` for automatic cleanup.
 *
 * @remarks
 * `registerTextDocumentContentProvider` makes our custom `silverstripe-embedded-content`
 * URI scheme resolvable by VS Code.  Without this registration, calling
 * `vscode.workspace.openTextDocument` with one of our virtual URIs would throw
 * because VS Code would have no provider to supply the content.
 */
export function registerCompletionSupport(
  context: vscode.ExtensionContext
): void {
  const contentProvider = new CompletionVirtualContentProvider();

  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      EMBEDDED_CONTENT_SCHEME,
      contentProvider
    )
  );

  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      { language: 'silverstripe' },
      {
        async provideCompletionItems(document, position, token, completionContext) {
          try {
            const source = document.getText();
            const offset = document.offsetAt(position);
            const mode = getLanguageModeAtOffset(source, offset);
            logDebug('Completion request received.', {
              filePath: document.uri.fsPath,
              line: position.line,
              character: position.character,
              mode,
              triggerCharacter: completionContext.triggerCharacter ?? null,
            });

            if (mode === 'silverstripe-comment') {
              logDebug('Skipping completion inside SilverStripe comment.', {
                filePath: document.uri.fsPath,
              });
              return undefined;
            }

            if (mode === 'silverstripe') {
              return provideSilverStripeCompletions(document, position, source, offset);
            }

            return provideEmbeddedLanguageCompletions(
              contentProvider,
              document,
              position,
              mode,
              completionContext.triggerCharacter,
              token
            );
          } catch (error) {
            logError('Completion provider failed.', error, {
              filePath: document.uri.fsPath,
              line: position.line,
              character: position.character,
            });
            return undefined;
          }
        },
      },
      ...COMPLETION_TRIGGER_CHARACTERS
    )
  );
}

/**
 * Build the SilverStripe-specific completion list for a cursor inside a
 * `<% ... %>` block.
 *
 * @param document - The active SilverStripe document.
 * @param position - The current cursor position.
 * @param source   - The full document text (avoids a second `getText()` call).
 * @param offset   - The cursor offset within `source`.
 * @returns A `CompletionList` containing keyword snippet items.
 *
 * @remarks
 * `new vscode.CompletionList(items, false)` — the second argument (`false`)
 * means the list is **not incomplete**.  VS Code uses this flag to decide whether
 * to re-request completions as the user continues typing.  Passing `false` tells
 * VS Code the list is exhaustive for this trigger, so it filters client-side
 * rather than firing another provider call on every keystroke.
 */
function provideSilverStripeCompletions(
  document: vscode.TextDocument,
  position: vscode.Position,
  source: string,
  offset: number
): vscode.CompletionList {
  const blockPrefix = getSilverStripeBlockPrefix(source, offset);
  if (!blockPrefix || blockPrefix.startsWith('<%--')) {
    logDebug('No SilverStripe completion context detected at cursor.', {
      filePath: document.uri.fsPath,
      line: position.line,
      character: position.character,
    });
    return new vscode.CompletionList([], false);
  }

  const range = getReplacementRange(document, position);
  const items = SILVERSTRIPE_TAG_DEFINITIONS.filter(
    (definition): definition is typeof definition & { snippet: string; sortText: string } =>
      typeof definition.snippet === 'string' && typeof definition.sortText === 'string'
  ).map((definition) => {
    const item = new vscode.CompletionItem(
      definition.keyword,
      vscode.CompletionItemKind.Snippet
    );

    item.detail = definition.detail;
    item.documentation = new vscode.MarkdownString(definition.documentation);
    item.insertText = buildSnippetInsertText(document, range, definition.snippet);
    item.range = range;
    item.sortText = definition.sortText;
    item.filterText = definition.keyword.replace(/\s+/g, '_');
    item.preselect = definition.sortText === '00-if';

    return item;
  });

  logDebug('Generated SilverStripe completion items.', {
    filePath: document.uri.fsPath,
    itemCount: items.length,
  });

  return new vscode.CompletionList(items, false);
}

/**
 * Delegate a completion request to VS Code's native HTML, CSS, or JS language
 * server by creating a virtual document containing the masked embedded content.
 *
 * @param contentProvider  - The virtual document provider to store content in.
 * @param document         - The real `.ss` document being edited.
 * @param position         - The current cursor position.
 * @param mode             - The embedded language mode at the cursor.
 * @param triggerCharacter - The character that triggered the completion, if any.
 * @param token            - A cancellation token; we bail early if cancelled.
 * @returns The completion results from the embedded language server, or
 *   `undefined` if cancelled or no completions are available.
 *
 * @remarks
 * **Virtual document delegation pattern:**
 * 1. Build the masked content (SS tokens replaced with spaces) for the given
 *    embedded language using {@link buildVirtualDocumentContent}.
 * 2. Store it in the `contentProvider` under a versioned virtual URI and fire
 *    `onDidChange` so VS Code reads the latest content.
 * 3. Ask VS Code to run `vscode.executeCompletionItemProvider` against that
 *    virtual URI at the same position — the native language server processes it
 *    as if it were a real `.html` / `.css` / `.js` file.
 * 4. Return the results directly; position offsets are already correct because
 *    the masking strategy preserves all character offsets.
 */
async function provideEmbeddedLanguageCompletions(
  contentProvider: CompletionVirtualContentProvider,
  document: vscode.TextDocument,
  position: vscode.Position,
  mode: HostLanguageMode,
  triggerCharacter: string | undefined,
  token: vscode.CancellationToken
): Promise<vscode.CompletionList | vscode.CompletionItem[] | undefined> {
  if (token.isCancellationRequested) {
    return undefined;
  }

  const uri = buildVirtualDocumentUri(document, mode);
  const content = buildVirtualDocumentContent(document.getText(), mode);
  logDebug('Delegating completion request to embedded language provider.', {
    filePath: document.uri.fsPath,
    mode,
    triggerCharacter: triggerCharacter ?? null,
    virtualUri: uri.toString(),
  });

  contentProvider.update(uri, content);
  try {
    const result = await vscode.commands.executeCommand<
      vscode.CompletionList | vscode.CompletionItem[] | undefined
    >('vscode.executeCompletionItemProvider', uri, position, triggerCharacter);
    const itemCount = Array.isArray(result)
      ? result.length
      : result instanceof vscode.CompletionList
        ? result.items.length
        : 0;
    logDebug('Embedded language completion returned results.', {
      filePath: document.uri.fsPath,
      mode,
      itemCount,
    });
    return result;
  } catch (error) {
    logError('Embedded completion command failed.', error, {
      filePath: document.uri.fsPath,
      languageMode: mode,
    });
    return undefined;
  }
}

/**
 * Build the snippet insert text for a SilverStripe keyword completion item.
 *
 * @param document - The active document; used to inspect the character before
 *   the replacement range.
 * @param range    - The range that will be replaced when the item is accepted.
 * @param snippet  - The raw snippet body from {@link SilverStripeTagDefinition}.
 * @returns A `SnippetString` ready to be set on the completion item.
 *
 * @remarks
 * **`needsLeadingSpace` check:** The completion is triggered inside `<% ... %>`.
 * If the cursor is immediately after `%` (i.e. the user typed `<%` and the
 * cursor is at `|` in `<%|`), the snippet must start with a space so the result
 * reads `<% if ... %>` rather than `<%if ... %>`.  We detect this by checking
 * whether the character just before the replacement range start is `%`.
 */
function buildSnippetInsertText(
  document: vscode.TextDocument,
  range: vscode.Range,
  snippet: string
): vscode.SnippetString {
  const offsetBeforeRange = document.offsetAt(range.start) - 1;
  const needsLeadingSpace =
    offsetBeforeRange >= 0 && document.getText().charAt(offsetBeforeRange) === '%';

  return new vscode.SnippetString(
    `${needsLeadingSpace ? ' ' : ''}${snippet}`
  );
}

/**
 * Build the virtual document URI for a given source document and embedded language.
 *
 * @param document - The real `.ss` source document.
 * @param language - The embedded language (`'html'`, `'css'`, or `'javascript'`).
 * @returns A `vscode.Uri` under the `silverstripe-embedded-content` scheme.
 *
 * @remarks
 * **URI structure:** `silverstripe-embedded-content://<language>/<encodedSourceUri>.<ext>?version=N`
 *
 * - The `language` authority segment hints to VS Code which language the
 *   document belongs to when it first opens.
 * - The `version` query parameter is the document's current version number.
 *   Including it ensures VS Code treats each edit as a *different* URI, busting
 *   any cached content and forcing a fresh read from our `ContentProvider`.
 *   Without versioning, VS Code might serve stale completions from a previous
 *   keystroke.
 */
function buildVirtualDocumentUri(
  document: vscode.TextDocument,
  language: HostLanguageMode
): vscode.Uri {
  const extension = language === 'css' ? 'css' : language === 'javascript' ? 'js' : 'html';
  const originalUri = encodeURIComponent(document.uri.toString(true));

  return vscode.Uri.parse(
    `${EMBEDDED_CONTENT_SCHEME}://${language}/${originalUri}.${extension}?version=${document.version}`
  );
}

/**
 * Calculate the range that a completion item should replace when accepted.
 * This prevents the accepted keyword from being appended to the partial word
 * the user has already typed.
 *
 * @param document - The active document.
 * @param position - The current cursor position.
 * @returns A range from the start of the current partial identifier to `position`.
 *   If the cursor is not inside an identifier, the range is a zero-length
 *   insertion point at `position`.
 */
function getReplacementRange(
  document: vscode.TextDocument,
  position: vscode.Position
): vscode.Range {
  const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
  const match = /[A-Za-z_][A-Za-z0-9_]*$/.exec(linePrefix);
  const startCharacter = match
    ? position.character - match[0].length
    : position.character;

  return new vscode.Range(position.line, startCharacter, position.line, position.character);
}
