/**
 * formatter/index.ts
 *
 * Orchestrates the complete formatting pipeline:
 *
 *   1. Normalise line endings to LF.
 *   2. (Optional) normaliseBlockTags - move SS control tags to own lines.
 *   3. protect - replace SS tokens with HTML-safe placeholders.
 *   4. formatHtml - run js-beautify on the protected source.
 *   5. restore - reinsert SS tokens.
 *   6. applySSIndentation - layer SS block indentation on top of HTML indent
 *      (this is where Bug B's fix lives — see `ssFormatter.ts`).
 *   7. Trim per-line trailing whitespace and enforce end-with-newline.
 *   8. If the original used CRLF, convert back.
 */

import { protect, restore } from './tokenizer';
import { formatHtml, type HtmlFormatOptions } from './htmlFormatter';
import { normalizeBlockTags, applySSIndentation } from './ssFormatter';

export interface FormatterOptions extends HtmlFormatOptions {
  /** When true, control-block tags inline with content are moved to their own lines first. */
  controlBlocksOnOwnLine: boolean;
}

export function format(source: string, options: FormatterOptions): string {
  if (source.trim() === '') {
    return source;
  }

  const hadCRLF = source.includes('\r\n');
  let text = hadCRLF ? source.replace(/\r\n/g, '\n') : source;

  if (options.controlBlocksOnOwnLine) {
    text = normalizeBlockTags(text);
  }

  const { protected: protectedText, restoreMap } = protect(text);

  let formatted = formatHtml(protectedText, {
    indentSize: options.indentSize,
    useTabs: options.useTabs,
    wrapAttributes: options.wrapAttributes,
    maxLineLength: options.maxLineLength,
    preserveNewlines: options.preserveNewlines,
    endWithNewline: options.endWithNewline,
  });

  formatted = restore(formatted, restoreMap);

  const indentStr = options.useTabs ? '\t' : ' '.repeat(options.indentSize);
  formatted = applySSIndentation(formatted, indentStr);

  const lines = formatted.split('\n');
  const cleanLines = lines.map((l) => l.trimEnd());

  let result = cleanLines.join('\n');
  if (options.endWithNewline) {
    if (!result.endsWith('\n')) {
      result += '\n';
    }
  } else {
    result = result.replace(/\n+$/, '');
  }

  if (hadCRLF) {
    result = result.replace(/\n/g, '\r\n');
  }

  return result;
}

export type { HtmlFormatOptions } from './htmlFormatter';
export { protect, restore, isFullyRestored } from './tokenizer';
export { normalizeBlockTags, applySSIndentation, classifyLine } from './ssFormatter';
