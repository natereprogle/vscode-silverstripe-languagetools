/**
 * onFormatting.ts
 *
 * `textDocument/formatting` and `textDocument/rangeFormatting` handlers.
 * The formatter itself is pure logic in `features/formatter/`.
 */

import type {
  DocumentFormattingParams,
  DocumentRangeFormattingParams,
  TextEdit,
} from 'vscode-languageserver/node';

import { documents } from '../documents';
import { logDebug, logError } from '../logger';
import { format, type FormatterOptions } from '../features/formatter';
import { settingsService } from '../initialization';
import type { SilverStripeSettings } from '../settings';

export async function handleFormatting(
  params: DocumentFormattingParams
): Promise<TextEdit[]> {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return [];
  }
  try {
    const source = document.getText();
    const settings = await settingsService().getSettings(document.uri);
    const options = buildFormatterOptions(settings, params.options);
    logDebug('Formatting full document.', {
      uri: document.uri,
      sourceLength: source.length,
    });
    const formatted = format(source, options);
    if (formatted === source) {
      return [];
    }
    return [
      {
        range: {
          start: { line: 0, character: 0 },
          end: document.positionAt(source.length),
        },
        newText: formatted,
      },
    ];
  } catch (error) {
    logError('Format handler failed.', error, { uri: document.uri });
    return [];
  }
}

export async function handleRangeFormatting(
  params: DocumentRangeFormattingParams
): Promise<TextEdit[]> {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return [];
  }
  try {
    const startLine = params.range.start.line;
    const endLine = params.range.end.line;
    const expanded = {
      start: { line: startLine, character: 0 },
      end: {
        line: endLine,
        character: lineLength(document, endLine),
      },
    };
    const source = document.getText(expanded);
    const settings = await settingsService().getSettings(document.uri);
    const options = buildFormatterOptions(settings, params.options);
    options.endWithNewline = false;
    logDebug('Formatting selected range.', {
      uri: document.uri,
      startLine,
      endLine,
      sourceLength: source.length,
    });
    const formatted = format(source, options);
    if (formatted === source) {
      return [];
    }
    return [{ range: expanded, newText: formatted }];
  } catch (error) {
    logError('Range format handler failed.', error, { uri: document.uri });
    return [];
  }
}

function lineLength(
  doc: { getText: (range: { start: { line: number; character: number }; end: { line: number; character: number } }) => string },
  line: number
): number {
  const text = doc.getText({
    start: { line, character: 0 },
    end: { line: line + 1, character: 0 },
  });
  return text.replace(/\r?\n$/, '').length;
}

function buildFormatterOptions(
  settings: SilverStripeSettings,
  editorOptions: { tabSize: number; insertSpaces: boolean }
): FormatterOptions {
  const indentSize =
    settings.format.indentSize !== null ? settings.format.indentSize : editorOptions.tabSize;
  const useTabs =
    settings.format.useTabs !== null
      ? settings.format.useTabs
      : !editorOptions.insertSpaces;
  return {
    indentSize,
    useTabs,
    controlBlocksOnOwnLine: settings.format.controlBlocksOnOwnLine,
    wrapAttributes: settings.format.wrapAttributes,
    maxLineLength: settings.format.maxLineLength,
    preserveNewlines: settings.format.preserveNewlines,
    endWithNewline: settings.format.endWithNewline,
  };
}
