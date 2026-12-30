/**
 * edits.ts — turns formatter output into LSP text edits.
 */

import type { FormattingOptions, Range, TextEdit } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import type { FormatSettings } from '../../settings';
import { format, type FormatterOptions } from './index';

/**
 * Formats a whole template.
 *
 * @param {TextDocument} document - The template.
 * @param {FormatSettings} settings - The formatting settings that apply to it.
 * @param {FormattingOptions} editor - The editor's own indentation, for what the settings
 *   leave open.
 * @returns {TextEdit[]} One edit that replaces everything, or none when nothing changes.
 */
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

/**
 * Formats every line the selection touches.
 *
 * Partial lines can't be indented, so the selection grows to whole ones.
 *
 * @param {TextDocument} document - The template.
 * @param {Range} range - The selection.
 * @param {FormatSettings} settings - The formatting settings that apply to the template.
 * @param {FormattingOptions} editor - The editor's own indentation, for what the settings
 *   leave open.
 * @returns {TextEdit[]} One edit that replaces those lines, or none when nothing changes.
 */
export function formatRange(
  document: TextDocument,
  { start, end }: Range,
  settings: FormatSettings,
  editor: FormattingOptions
): TextEdit[] {
  // Read the last line to know where it ends.
  const lastLine = document.getText({
    start: { line: end.line, character: 0 },
    end: { line: end.line + 1, character: 0 },
  });
  const range = {
    start: { line: start.line, character: 0 },
    end: { line: end.line, character: lastLine.replace(/\r?\n$/, '').length },
  };
  // The line break after the selection is not part of it, so don't add another.
  return edit(document, range, { ...toOptions(settings, editor), endWithNewline: false });
}

/**
 * Formats part of a document.
 *
 * @param {TextDocument} document - The template.
 * @param {Range} range - The part to format.
 * @param {FormatterOptions} options - How to format it.
 * @returns {TextEdit[]} One edit, or none when the text is already formatted.
 */
function edit(document: TextDocument, range: Range, options: FormatterOptions): TextEdit[] {
  const source = document.getText(range);
  const newText = format(source, options);
  return newText === source ? [] : [{ range, newText }];
}

/**
 * Fills in the indentation from the editor where the settings leave it open.
 *
 * @param {FormatSettings} settings - The formatting settings.
 * @param {FormattingOptions} editor - The editor's tab size and whether it inserts
 *   spaces.
 * @returns {FormatterOptions} Options with every value set.
 */
function toOptions(settings: FormatSettings, editor: FormattingOptions): FormatterOptions {
  return {
    ...settings,
    indentSize: settings.indentSize ?? editor.tabSize,
    useTabs: settings.useTabs ?? !editor.insertSpaces,
  };
}
