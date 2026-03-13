import * as vscode from 'vscode';
import { VOID_ELEMENTS } from '../constants';
import { getLanguageModeAtOffset } from '../embedded/regions';
import { logDebug, logError } from '../logger';

/**
 * Maps each SS block-opening keyword to its corresponding closing keyword.
 * Used to determine what closing tag to insert when an opener's `%>` is typed.
 */
const SILVERSTRIPE_BLOCK_CLOSERS: Record<string, string> = {
  if: 'end_if',
  with: 'end_with',
  loop: 'end_loop',
  cached: 'end_cached',
  uncached: 'end_uncached',
};

/**
 * The insertion payload returned by {@link getAutoCloseInsertion} when a
 * closing tag should be inserted.
 */
interface AutoCloseResult {
  /** Whether this is an HTML tag closer or a SilverStripe block closer. */
  kind: 'html' | 'silverstripe';
  /**
   * The VS Code snippet string to insert (e.g. `'$0</div>'` or
   * `'$0<% end_if %>'`).  The `$0` tab-stop positions the cursor before the
   * closing tag, matching VS Code's native auto-close behaviour.
   */
  snippet: string;
  /** The line/character position at which to insert the snippet. */
  position: { line: number; character: number };
}

/**
 * Controls whether auto-closing is active for each tag type.
 * Individual flags are resolved from the extension settings by
 * {@link resolveAutoCloseSetting}.
 */
export interface AutoCloseSettings {
  /** Whether to auto-close HTML tags (e.g. insert `</div>` after `<div>`). */
  html: boolean;
  /** Whether to auto-close SilverStripe block tags (e.g. insert `<% end_if %>` after `<% if ... %>`). */
  silverstripe: boolean;
}

/**
 * User-facing setting value for controlling auto-close behaviour.
 *
 * - `'enabled'`  - Always auto-close, regardless of VS Code's built-in setting.
 * - `'disabled'` - Never auto-close.
 * - `'inherit'`  - Delegate to the parent setting: for `htmlTags` this is
 *   VS Code's own `html.autoClosingTags`; for `silverstripeTags` this is
 *   the resolved value of `silverstripe.autoClose.htmlTags`.
 */
export type AutoCloseSettingMode = 'enabled' | 'disabled' | 'inherit';

const DEFAULT_AUTO_CLOSE_SETTINGS: AutoCloseSettings = {
  html: true,
  silverstripe: true,
};

/**
 * Register the auto-close tag feature for SilverStripe documents.
 *
 * @param context - The VS Code extension context; the event listener disposable
 *   is pushed onto `context.subscriptions` for automatic cleanup.
 *
 * @remarks
 * **`pendingDocuments` Set — preventing infinite loops:**
 * Inserting a closing tag via `editor.insertSnippet` fires `onDidChangeTextDocument`
 * again.  Without a guard this would trigger another insertion, and so on.
 * We add the document URI to `pendingDocuments` before inserting, then remove it
 * at the start of the next event — effectively skipping our own synthetic change.
 *
 * **Event-loop filtering:**
 * `onDidChangeTextDocument` fires on every keystroke.  We only act when:
 * - Exactly one content change occurred (not a multi-cursor or paste operation).
 * - The inserted character is exactly `>` with no range replacement (i.e. the
 *   user literally typed `>`, closing either an HTML tag or an SS block tag).
 * - The active editor cursor is still at the insertion point (the user has not
 *   moved it between the keystroke and the async handler running).
 *
 * **`undoStopBefore/After: false`:**
 * Passing both undo-stop flags as `false` merges the auto-close insertion into
 * the same undo transaction as the `>` that triggered it.  Pressing Ctrl+Z
 * removes both the closing tag and the `>` in one step, matching VS Code's
 * native HTML auto-close feel.
 */
export function registerAutoCloseSupport(
  context: vscode.ExtensionContext
): void {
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
          event.document.languageId !== 'silverstripe' ||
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
        if (!isSelectionAtInsertion(currentOffset, change.rangeOffset, insertionOffset)) {
          return;
        }

        const autoClose = getAutoCloseInsertion(
          event.document.getText(),
          insertionOffset,
          getAutoCloseSettings(event.document.uri)
        );
        if (!autoClose) {
          logDebug('Auto-close skipped: no matching opener at insertion point.', {
            filePath: event.document.uri.fsPath,
          });
          return;
        }

        logDebug('Auto-close inserting closing tag snippet.', {
          filePath: event.document.uri.fsPath,
          kind: autoClose.kind,
        });

        pendingDocuments.add(documentKey);
        await editor.insertSnippet(
          new vscode.SnippetString(autoClose.snippet),
          new vscode.Position(
            autoClose.position.line,
            autoClose.position.character
          ),
          {
            undoStopBefore: false,
            undoStopAfter: false,
          }
        );
      } catch (error) {
        logError('Auto-close handler failed.', error, {
          filePath: event.document.uri.fsPath,
        });
      }
    })
  );
}

/**
 * Determine whether a closing tag should be inserted after the character at
 * `offset`, and return the snippet and position if so.
 *
 * Exported so that unit tests can exercise the logic without a live VS Code
 * environment.
 *
 * @param source   - The current document text (after the `>` has been inserted).
 * @param offset   - The offset immediately after the triggering `>` character.
 * @param settings - Auto-close settings controlling which tag types are active.
 * @returns An {@link AutoCloseResult} describing the snippet to insert, or
 *   `undefined` if no closing tag is needed.
 */
export function getAutoCloseInsertion(
  source: string,
  offset: number,
  settings: AutoCloseSettings = DEFAULT_AUTO_CLOSE_SETTINGS
): AutoCloseResult | undefined {
  const silverstripeKeyword = getTrailingSilverStripeOpener(source, offset);
  if (silverstripeKeyword) {
    if (!settings.silverstripe) {
      return undefined;
    }

    const closer = SILVERSTRIPE_BLOCK_CLOSERS[silverstripeKeyword];
    if (!closer || hasExistingSilverStripeCloser(source, offset, closer)) {
      return undefined;
    }

    return {
      kind: 'silverstripe',
      snippet: `$0<% ${closer} %>`,
      position: positionAt(source, offset),
    };
  }

  const mode = getLanguageModeAtOffset(source, offset);
  if (mode !== 'html' || !settings.html) {
    return undefined;
  }

  const htmlTagName = getTrailingHtmlTagName(source, offset);
  if (
    !htmlTagName ||
    VOID_ELEMENTS.has(htmlTagName) ||
    hasExistingHtmlCloser(source, offset, htmlTagName)
  ) {
    return undefined;
  }

  return {
    kind: 'html',
    snippet: `$0</${htmlTagName}>`,
    position: positionAt(source, offset),
  };
}

/**
 * Resolve an {@link AutoCloseSettingMode} value to a boolean.
 *
 * @param mode                - The configured mode, or `undefined` if not set.
 * @param htmlAutoClosingTags - The current value of VS Code's built-in
 *   `html.autoClosingTags` setting; used when `mode` is `'native'`.
 * @returns `true` if auto-closing should be active, `false` otherwise.
 *
 * @remarks
 * The `'inherit'` option exists so the extension defers to the parent setting
 * instead of forcing its own opinion. For `htmlTags` this is VS Code's built-in
 * `html.autoClosingTags`; for `silverstripeTags` this is the resolved
 * `htmlTags` value.
 */
export function resolveAutoCloseSetting(
  mode: AutoCloseSettingMode | undefined,
  parentValue: boolean
): boolean {
  switch (mode) {
    case 'enabled':
      return true;
    case 'disabled':
      return false;
    case 'inherit':
    case undefined:
      return parentValue;
  }
}

/**
 * Return `true` when the cursor's current offset is within the range that
 * was just modified by the triggering keystroke.
 *
 * Exported so that unit tests can verify the guard logic without a live editor.
 *
 * @param currentOffset       - The current cursor offset in the document.
 * @param insertionStartOffset - The offset at the start of the inserted character.
 * @param insertionEndOffset   - The offset immediately after the inserted character.
 * @returns `true` if the cursor is at or within the insertion range; `false` if
 *   the user has navigated away since the keystroke fired.
 */
export function isSelectionAtInsertion(
  currentOffset: number,
  insertionStartOffset: number,
  insertionEndOffset: number
): boolean {
  return (
    currentOffset >= insertionStartOffset && currentOffset <= insertionEndOffset
  );
}

/**
 * Read the `silverstripe.autoClose` settings and resolve them to a concrete
 * {@link AutoCloseSettings} object.
 *
 * @param resource - The URI of the document being edited; used for
 *   workspace-folder-scoped configuration lookup.
 * @returns The resolved auto-close settings for the given resource.
 */
function getAutoCloseSettings(
  resource: vscode.Uri
): AutoCloseSettings {
  const silverstripeConfig = vscode.workspace.getConfiguration(
    'silverstripe',
    resource
  );
  const htmlConfig = vscode.workspace.getConfiguration('html', resource);
  const htmlAutoClosingTags = htmlConfig.get<boolean>('autoClosingTags', true);

  const htmlResolved = resolveAutoCloseSetting(
    silverstripeConfig.get<AutoCloseSettingMode>('autoClose.htmlTags', 'inherit'),
    htmlAutoClosingTags
  );

  return {
    html: htmlResolved,
    silverstripe: resolveAutoCloseSetting(
      silverstripeConfig.get<AutoCloseSettingMode>('autoClose.silverstripeTags', 'inherit'),
      htmlResolved
    ),
  };
}

/**
 * Extract the HTML tag name from the text immediately before `offset`, if the
 * text ends with a complete (non-self-closing, non-closing) HTML open tag.
 *
 * @param source - The full document text.
 * @param offset - The offset immediately after the `>` character.
 * @returns The lowercase tag name (e.g. `'div'`), or `undefined` if the
 *   preceding text is not a valid HTML open tag.
 */
function getTrailingHtmlTagName(
  source: string,
  offset: number
): string | undefined {
  const prefix = source.slice(0, offset);
  const lastLt = prefix.lastIndexOf('<');
  if (lastLt === -1) {
    return undefined;
  }

  const candidate = prefix.slice(lastLt);
  if (
    candidate.startsWith('</') ||
    candidate.startsWith('<!--') ||
    candidate.startsWith('<!') ||
    candidate.startsWith('<?')
  ) {
    return undefined;
  }

  const match = /^<([A-Za-z][\w:-]*)(?:"[^"]*"|'[^']*'|[^"'<>])*?>$/.exec(
    candidate
  );
  if (!match || /\/\s*>$/.test(candidate)) {
    return undefined;
  }

  return match[1].toLowerCase();
}

/**
 * Extract the SS block-opening keyword from the text immediately before `offset`,
 * if the text ends with a complete `<% opener ... %>` block tag.
 *
 * @param source - The full document text.
 * @param offset - The offset immediately after the `>` character.
 * @returns The opener keyword (e.g. `'if'`, `'loop'`), or `undefined` if the
 *   preceding text is not a complete SS block-opening tag.
 */
function getTrailingSilverStripeOpener(
  source: string,
  offset: number
): keyof typeof SILVERSTRIPE_BLOCK_CLOSERS | undefined {
  const prefix = source.slice(0, offset);
  const lastOpen = prefix.lastIndexOf('<%');
  if (lastOpen === -1) {
    return undefined;
  }

  const candidate = prefix.slice(lastOpen);
  const match = /^<%\s*(if|with|loop|cached|uncached)\b[\s\S]*%>$/.exec(
    candidate
  );

  return match?.[1] as keyof typeof SILVERSTRIPE_BLOCK_CLOSERS | undefined;
}

/**
 * Return `true` if the text immediately after `offset` already starts with a
 * `</tagName>` closing tag, indicating the user or another extension already
 * closed it.
 *
 * @param source  - The full document text.
 * @param offset  - The position after the triggering `>`.
 * @param tagName - The lowercase HTML tag name to check for.
 */
function hasExistingHtmlCloser(
  source: string,
  offset: number,
  tagName: string
): boolean {
  const suffix = source.slice(offset);
  return new RegExp(`^\\s*</${escapeRegex(tagName)}\\s*>`, 'i').test(suffix);
}

/**
 * Return `true` if the text immediately after `offset` already starts with the
 * expected `<% closer %>` tag, so we don't insert a duplicate.
 *
 * @param source - The full document text.
 * @param offset - The position after the triggering `>`.
 * @param closer - The SS closing keyword to check for (e.g. `'end_if'`).
 */
function hasExistingSilverStripeCloser(
  source: string,
  offset: number,
  closer: string
): boolean {
  const suffix = source.slice(offset);
  return new RegExp(`^\\s*<%\\s*${escapeRegex(closer)}\\b[^%]*%>`).test(suffix);
}

/**
 * Convert a zero-based character `offset` in `source` to a `{line, character}`
 * position object suitable for constructing a VS Code `Position`.
 *
 * @param source - The full document text.
 * @param offset - The zero-based character offset.
 * @returns A plain object with `line` (zero-based) and `character` (zero-based)
 *   fields.
 */
function positionAt(
  source: string,
  offset: number
): { line: number; character: number } {
  const prefix = source.slice(0, offset);
  const lines = prefix.split('\n');

  return {
    line: lines.length - 1,
    character: lines[lines.length - 1].length,
  };
}

/**
 * Escape special regex metacharacters in `value` so it can be safely embedded
 * in a `RegExp` constructor.
 *
 * @param value - The raw string to escape.
 * @returns The escaped string.
 */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
