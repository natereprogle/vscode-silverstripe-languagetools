/* eslint-disable @typescript-eslint/naming-convention */
/**
 * htmlFormatter.ts
 *
 * Thin wrapper around js-beautify's HTML formatter.  Accepts VS Code editor
 * settings so the extension respects the user's workspace indentation config.
 */

import { html_beautify, HTMLBeautifyOptions } from 'js-beautify';
import { VOID_ELEMENTS } from '../constants';

export interface HtmlFormatOptions {
  /** Number of spaces per indent level (ignored when useTabs is true). */
  indentSize: number;
  /** Use hard-tab characters instead of spaces. */
  useTabs: boolean;
  /**
   * How to wrap long attribute lists.
   * Matches the js-beautify `wrap_attributes` option strings.
   */
  wrapAttributes:
    | 'auto'
    | 'force'
    | 'force-aligned'
    | 'force-expand-multiline'
    | 'aligned-multiple'
    | 'preserve'
    | 'preserve-aligned';
  /** Column at which to wrap attributes (0 = no limit). */
  maxLineLength: number;
  /** Keep up to one blank line between elements. */
  preserveNewlines: boolean;
  /** Ensure the file ends with a newline. */
  endWithNewline: boolean;
}

/**
 * Format an HTML (or protected-SS) string using js-beautify.
 *
 * @param source  - The HTML source to format (SS tokens already replaced with
 *   HTML-safe placeholders by the tokenizer's {@link protect} step).
 * @param options - Formatting preferences derived from the user's VS Code editor
 *   settings and extension configuration.
 * @returns The formatted HTML string.
 *
 * @remarks
 * **`templating: ['django']`** — This option instructs js-beautify to treat
 * `<!-- __SS... -->` placeholder comments as opaque template tags rather than
 * as ordinary HTML comments.  Without it, js-beautify would attempt to
 * re-indent the placeholder content, potentially moving block-level tags inside
 * comments and corrupting the placeholders that {@link restore} needs to find.
 * The `'django'` mode is the closest built-in preset: it tells the beautifier
 * that `{{ }}` / `{% %}` / `{# #}` style markers should be left alone.
 * Because our placeholders are inside `<!-- -->` HTML comments they are already
 * mostly safe, but the explicit `templating` flag provides an extra guarantee.
 *
 * Design notes:
 * - `indent_inner_html` is true so content inside <head>/<body> gets indented.
 * - `inline` elements list is kept at js-beautify defaults so normal HTML
 *   inline text (spans, links, etc.) is not broken across lines unnecessarily.
 * - `extra_liners` adds a blank line before </body> and </html> for readability.
 */
export function formatHtml(source: string, options: HtmlFormatOptions): string {
  const beautifyOptions: HTMLBeautifyOptions = {
    indent_size: options.useTabs ? 1 : options.indentSize,
    indent_char: options.useTabs ? '\t' : ' ',
    max_preserve_newlines: options.preserveNewlines ? 1 : 0,
    preserve_newlines: options.preserveNewlines,
    indent_inner_html: true,
    wrap_line_length: options.maxLineLength,
    wrap_attributes: options.wrapAttributes,
    // Keep the standard void elements so self-closing tags work correctly.
    void_elements: [...VOID_ELEMENTS],
    extra_liners: ['head', 'body', '/html'],
    end_with_newline: options.endWithNewline,
    // Templating languages: treat <!-- SS placeholder comments --> as-is.
    // js-beautify honours this by not re-indenting comment content.
    templating: ['django'],
  };

  return html_beautify(source, beautifyOptions);
}
