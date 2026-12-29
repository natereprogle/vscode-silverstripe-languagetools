/**
 * edits.ts — turns formatter output into LSP text edits.
 */

import type { FormattingOptions, Range, TextEdit } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import type { FormatSettings } from '../../settings';
import { format, type FormatterOptions } from './index';

export function formatDocument(
  document: TextDocument,
  settings: FormatSettings,
  editor: FormattingOptions
): TextEdit[] {
  const range = {
    start: { line: 0, character: 0 },
    end: document.positionAt(document.getText().length),
  };
  return edit(document, range, toOptions(settings, editor));
}

/** Formats every line the selection touches. */
export function formatRange(
  document: TextDocument,
  { start, end }: Range,
  settings: FormatSettings,
  editor: FormattingOptions
): TextEdit[] {
  const lastLine = document.getText({
    start: { line: end.line, character: 0 },
    end: { line: end.line + 1, character: 0 },
  });
  const range = {
    start: { line: start.line, character: 0 },
    end: { line: end.line, character: lastLine.replace(/\r?\n$/, '').length },
  };
  return edit(document, range, { ...toOptions(settings, editor), endWithNewline: false });
}

function edit(document: TextDocument, range: Range, options: FormatterOptions): TextEdit[] {
  const source = document.getText(range);
  const newText = format(source, options);
  return newText === source ? [] : [{ range, newText }];
}

function toOptions(settings: FormatSettings, editor: FormattingOptions): FormatterOptions {
  return {
    ...settings,
    indentSize: settings.indentSize ?? editor.tabSize,
    useTabs: settings.useTabs ?? !editor.insertSpaces,
  };
}
