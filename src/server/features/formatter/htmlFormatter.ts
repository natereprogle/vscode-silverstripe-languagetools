/**
 * htmlFormatter.ts
 *
 * Thin wrapper around js-beautify's HTML formatter.  Scripts and styles are
 * formatted separately; see `embeddedCode.ts`.
 */

import { html_beautify, type HTMLBeautifyOptions } from 'js-beautify';
import { VOID_ELEMENTS } from '../../../shared/constants';

/** The options that js-beautify's HTML formatter is given. */
export interface HtmlFormatOptions {
  /** Spaces per indent level (ignored when `useTabs` is true). */
  indentSize: number;
  /** Use hard tabs instead of spaces. */
  useTabs: boolean;
  /** How to wrap long attribute lists (mirrors js-beautify's `wrap_attributes`). */
  wrapAttributes:
    | 'auto'
    | 'force'
    | 'force-aligned'
    | 'force-expand-multiline'
    | 'aligned-multiple'
    | 'preserve'
    | 'preserve-aligned';
  /** Column at which to wrap attributes (`0` disables wrapping). */
  maxLineLength: number;
  /** Keep up to one blank line between elements. */
  preserveNewlines: boolean;
  /** Ensure the file ends with a newline. */
  endWithNewline: boolean;
}

/**
 * Format an HTML (or SS) source string using js-beautify.
 *
 * **`templating: ['erb']` — why ERB, not Django?**
 *
 * SilverStripe tags share the ERB token shape: anything between `<%` and `%>`
 * is opaque.
 *
 * @param {string} source - The template, with script and style bodies taken out.
 * @param {HtmlFormatOptions} options - Indentation, wrapping and blank lines.
 * @returns {string} The formatted text.
 */
export function formatHtml(source: string, options: HtmlFormatOptions): string {
  const indentChar = options.useTabs ? '\t' : ' ';
  // js-beautify counts characters, so one level is a single tab.
  const indentSize = options.useTabs ? 1 : options.indentSize;

  // `content_unformatted` replaces js-beautify's default list, so `pre` and
  // `textarea` must be repeated: their whitespace is visible on the page.
  // Only styles in another language than CSS get this far; leave those alone.
  const beautifyOptions = {
    indent_size: indentSize,
    indent_char: indentChar,
    max_preserve_newlines: options.preserveNewlines ? 2 : 0,
    preserve_newlines: options.preserveNewlines,
    indent_inner_html: true,
    wrap_line_length: options.maxLineLength,
    wrap_attributes: options.wrapAttributes,
    void_elements: [...VOID_ELEMENTS],
    extra_liners: ['head', 'body', '/html'],
    end_with_newline: options.endWithNewline,
    templating: ['erb'],
    content_unformatted: ['style', 'pre', 'textarea'],
  } as unknown as HTMLBeautifyOptions;

  return html_beautify(source, beautifyOptions);
}
