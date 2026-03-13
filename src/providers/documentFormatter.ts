/**
 * documentFormatter.ts
 *
 * Registers the VS Code document formatter for the `silverstripe` language and
 * the opt-in command for formatting an active HTML file as a SilverStripe template.
 *
 * This module owns:
 *  - Document formatter provider registration (full document + range)
 *  - The `silverstripe.forceFormat` command
 *  - `buildFormatterOptions` - maps VS Code editor settings to formatter options
 */

import * as vscode from 'vscode';
import { format, FormatterOptions } from '../formatter/index';
import { logDebug, logError, logInfo } from '../logger';

/**
 * Register VS Code document formatting providers for the `silverstripe` language
 * and an opt-in command for formatting active HTML files as SilverStripe templates.
 *
 * @param context - The VS Code extension context; all disposables are pushed onto
 *   `context.subscriptions` for automatic cleanup on deactivation.
 *
 * @remarks
 * VS Code calls `provideDocumentFormattingEdits` whenever the user triggers
 * "Format Document" (default: Shift+Alt+F) on a `.ss` file.  The provider
 * must return an array of {@link vscode.TextEdit} objects; VS Code applies them
 * atomically as a single undoable operation.
 *
 * A separate range formatter is also registered so "Format Selection" works
 * correctly.  Both delegates share {@link buildFormatterOptions} to read the
 * same configuration values.
 */
export function registerDocumentFormatterSupport(
  context: vscode.ExtensionContext
): void {
  const ssFormatterDisposable = vscode.languages.registerDocumentFormattingEditProvider(
    { language: 'silverstripe' },
    {
      provideDocumentFormattingEdits(
        document: vscode.TextDocument,
        formattingOptions: vscode.FormattingOptions
      ): vscode.TextEdit[] {
        return formatDocument(document, formattingOptions);
      },
    }
  );

  // Range formatter - useful for formatting only the selected region.
  const ssRangeFormatterDisposable = vscode.languages.registerDocumentRangeFormattingEditProvider(
    { language: 'silverstripe' },
    {
      provideDocumentRangeFormattingEdits(
        document: vscode.TextDocument,
        range: vscode.Range,
        formattingOptions: vscode.FormattingOptions
      ): vscode.TextEdit[] {
        return formatDocumentRange(document, range, formattingOptions);
      },
    }
  );

  // Opt-in command for formatting the active file as a SilverStripe/HTML
  // template regardless of the language id.  Intentionally NOT registered as
  // a default HTML document formatter to preserve VS Code's built-in HTML
  // language server features (IntelliSense, hover, validation, etc.).
  const commandDisposable = vscode.commands.registerCommand(
    'silverstripe.forceFormat',
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showInformationMessage('No active editor.');
        return;
      }

      const langId = editor.document.languageId;
      if (langId !== 'silverstripe' && langId !== 'html') {
        const proceed = await vscode.window.showWarningMessage(
          `This file is not an HTML or SilverStripe template (language: ${langId}). Format anyway?`,
          'Yes',
          'No'
        );
        if (proceed !== 'Yes') {
          return;
        }
      }

      const edits = formatDocument(editor.document, {
        tabSize: editor.options.tabSize as number,
        insertSpaces: editor.options.insertSpaces as boolean,
      });

      logInfo('Running force format command.', {
        languageId: editor.document.languageId,
        filePath: editor.document.uri.fsPath,
        editCount: edits.length,
      });

      await editor.edit((editBuilder) => {
        for (const edit of edits) {
          editBuilder.replace(edit.range, edit.newText);
        }
      });
    }
  );

  context.subscriptions.push(
    ssFormatterDisposable,
    ssRangeFormatterDisposable,
    commandDisposable
  );
}

/**
 * Format an entire document, returning a single TextEdit that replaces all
 * content.  VS Code guarantees this is applied atomically.
 *
 * @param document          - The VS Code text document to format.
 * @param formattingOptions - VS Code-supplied options containing `tabSize` and
 *   `insertSpaces`; used as fallback when the extension configuration does not
 *   override them.
 * @returns An array containing exactly one {@link vscode.TextEdit} (full replace),
 *   or an empty array if formatting is a no-op or an error occurs.
 */
function formatDocument(
  document: vscode.TextDocument,
  formattingOptions: vscode.FormattingOptions
): vscode.TextEdit[] {
  const source = document.getText();
  const options = buildFormatterOptions(formattingOptions);
  logDebug('Formatting full document.', {
    filePath: document.uri.fsPath,
    sourceLength: source.length,
    tabSize: options.indentSize,
    useTabs: options.useTabs,
  });

  let formatted: string;
  try {
    formatted = format(source, options);
  } catch (err) {
    logError('Formatter failed for full document.', err, {
      filePath: document.uri.fsPath,
    });
    vscode.window.showErrorMessage(
      `SilverStripe formatter error: ${err instanceof Error ? err.message : String(err)}`
    );
    return [];
  }

  if (formatted === source) {
    logDebug('Formatter produced no changes for full document.', {
      filePath: document.uri.fsPath,
    });
    return []; // No-op - nothing changed.
  }

  const fullRange = new vscode.Range(
    document.positionAt(0),
    document.positionAt(source.length)
  );
  return [vscode.TextEdit.replace(fullRange, formatted)];
}

/**
 * Format only the selected range within a document.
 * The range is expanded to complete lines so indentation is always correct.
 *
 * @param document          - The VS Code text document containing the range.
 * @param range             - The range selected by the user; expanded to full
 *   lines before formatting.
 * @param formattingOptions - VS Code-supplied indent options (fallback values).
 * @returns An array containing exactly one {@link vscode.TextEdit} for the
 *   expanded range, or an empty array if the result is unchanged or an error
 *   occurs.
 */
function formatDocumentRange(
  document: vscode.TextDocument,
  range: vscode.Range,
  formattingOptions: vscode.FormattingOptions
): vscode.TextEdit[] {
  // Expand range to full lines.
  const expandedRange = new vscode.Range(
    new vscode.Position(range.start.line, 0),
    new vscode.Position(range.end.line, document.lineAt(range.end.line).text.length)
  );

  const source = document.getText(expandedRange);
  const options = buildFormatterOptions(formattingOptions);
  // Range formatting: don't enforce end-with-newline for partial documents.
  options.endWithNewline = false;
  logDebug('Formatting selected range.', {
    filePath: document.uri.fsPath,
    startLine: expandedRange.start.line,
    endLine: expandedRange.end.line,
    sourceLength: source.length,
  });

  let formatted: string;
  try {
    formatted = format(source, options);
  } catch (err) {
    logError('Formatter failed for selected range.', err, {
      filePath: document.uri.fsPath,
      startLine: expandedRange.start.line,
      endLine: expandedRange.end.line,
    });
    vscode.window.showErrorMessage(
      `SilverStripe formatter error: ${err instanceof Error ? err.message : String(err)}`
    );
    return [];
  }

  if (formatted === source) {
    logDebug('Formatter produced no changes for selected range.', {
      filePath: document.uri.fsPath,
      startLine: expandedRange.start.line,
      endLine: expandedRange.end.line,
    });
    return [];
  }

  return [vscode.TextEdit.replace(expandedRange, formatted)];
}

/**
 * Build the FormatterOptions from VS Code's editor settings and the extension
 * configuration.  Editor settings take precedence for indent size / tabs so
 * the formatter always matches the current file's configured style.
 *
 * @param editorOptions - VS Code-supplied formatting options for the current
 *   file (tab size and space/tab preference).
 * @returns A fully-populated {@link FormatterOptions} object ready to pass to
 *   {@link format}.
 */
function buildFormatterOptions(
  editorOptions: vscode.FormattingOptions
): FormatterOptions {
  const config = vscode.workspace.getConfiguration('silverstripe.format');

  // Honour explicit extension settings; fall back to VS Code editor options.
  const configIndentSize = config.get<number | null>('indentSize');
  const configUseTabs = config.get<boolean | null>('useTabs');

  // `!= null` intentionally uses loose equality to catch both `null` and
  // `undefined` in one check.  The eslint `eqeqeq` rule is disabled on these
  // lines because `config.get<T>()` returns `T | undefined`, and a setting
  // value of `0` or `false` must not be treated as "not configured".
  const indentSize: number =
    // eslint-disable-next-line eqeqeq
    configIndentSize != null ? configIndentSize : editorOptions.tabSize ?? 4;
  const useTabs: boolean =
    // eslint-disable-next-line eqeqeq
    configUseTabs != null ? configUseTabs : !(editorOptions.insertSpaces ?? true);

  return {
    indentSize,
    useTabs,
    controlBlocksOnOwnLine: config.get<boolean>('controlBlocksOnOwnLine') ?? true,
    wrapAttributes: config.get<FormatterOptions['wrapAttributes']>('wrapAttributes') ?? 'auto',
    maxLineLength: config.get<number>('maxLineLength') ?? 0,
    preserveNewlines: config.get<boolean>('preserveNewlines') ?? true,
    endWithNewline: config.get<boolean>('endWithNewline') ?? true,
  };
}
