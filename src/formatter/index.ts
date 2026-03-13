/**
 * index.ts  (formatter entry point)
 *
 * Orchestrates the complete formatting pipeline for SilverStripe .ss files
 * and optionally for HTML files that embed SilverStripe template syntax.
 *
 * Pipeline:
 *   1.  Normalize line endings to LF for consistent processing.
 *   2.  (Optional) normalizeBlockTags - ensure control block tags are on their
 *       own lines before handing off to the HTML formatter.
 *   3.  protect - replace SS tokens with HTML-safe placeholders so js-beautify
 *       does not corrupt them.
 *   4.  formatHtml - run js-beautify on the placeholder-containing source.
 *   5.  restore - put the original SS tokens back in place.
 *   6.  applySSIndentation - add one extra indent level for content inside SS
 *       control blocks (if / with / loop / cached / uncached).
 *   7.  Normalise trailing whitespace / final newline.
 *   8.  If the original source used CRLF, convert back.
 */

import { protect, restore } from './tokenizer';
import { formatHtml, HtmlFormatOptions } from './htmlFormatter';
import { normalizeBlockTags, applySSIndentation } from './ssFormatter';

export interface FormatterOptions extends HtmlFormatOptions {
  /**
   * When true (default), block control tags that appear inline with HTML
   * content are automatically placed on their own lines before formatting.
   */
  controlBlocksOnOwnLine: boolean;
}

/**
 * Format a SilverStripe (or HTML+SS) template string.
 *
 * @param source   - The raw template text (may use LF or CRLF line endings).
 * @param options  - Formatting options; extends {@link HtmlFormatOptions} with
 *   SS-specific settings.
 * @returns The formatted template text, with the original line-ending style
 *   preserved.
 */
export function format(source: string, options: FormatterOptions): string {
  if (source.trim() === '') {
    return source;
  }

  // ── 1. Normalise line endings ──────────────────────────────────────────────
  const hadCRLF = source.includes('\r\n');
  let text = hadCRLF ? source.replace(/\r\n/g, '\n') : source;

  // ── 2. Optionally ensure SS control block tags are on their own lines ──────
  if (options.controlBlocksOnOwnLine) {
    text = normalizeBlockTags(text);
  }

  // ── 3. Protect SilverStripe tokens ────────────────────────────────────────
  const { protected: protectedText, restoreMap } = protect(text);

  // ── 4. Format the HTML (with SS tokens replaced by safe placeholders) ─────
  let formatted = formatHtml(protectedText, {
    indentSize: options.indentSize,
    useTabs: options.useTabs,
    wrapAttributes: options.wrapAttributes,
    maxLineLength: options.maxLineLength,
    preserveNewlines: options.preserveNewlines,
    endWithNewline: options.endWithNewline,
  });

  // ── 5. Restore SilverStripe tokens ────────────────────────────────────────
  formatted = restore(formatted, restoreMap);

  // ── 6. Apply SS block indentation ─────────────────────────────────────────
  // Build the indentation unit string from the same settings used by the HTML
  // formatter so both passes are always consistent.
  const indentStr = options.useTabs
    ? '\t'
    : ' '.repeat(options.indentSize);

  formatted = applySSIndentation(formatted, indentStr);

  // ── 7. Normalise trailing whitespace on each line ─────────────────────────
  const lines = formatted.split('\n');
  const cleanLines = lines.map((l) => l.trimEnd());

  // Enforce end-with-newline behaviour (js-beautify may or may not add one).
  let result = cleanLines.join('\n');
  if (options.endWithNewline) {
    if (!result.endsWith('\n')) {
      result += '\n';
    }
  } else {
    result = result.replace(/\n+$/, '');
  }

  // ── 8. Restore CRLF if the original used it ───────────────────────────────
  if (hadCRLF) {
    result = result.replace(/\n/g, '\r\n');
  }

  return result;
}

/**
 * Re-export sub-module types and helpers so callers only need to import from
 * the formatter index.  This gives consumers a single stable import point and
 * lets us reorganise sub-modules in the future without breaking callers.
 */
export type { HtmlFormatOptions } from './htmlFormatter';
export { protect, restore, isFullyRestored } from './tokenizer';
export { normalizeBlockTags, applySSIndentation, classifyLine } from './ssFormatter';
