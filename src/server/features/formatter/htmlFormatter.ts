/* eslint-disable @typescript-eslint/naming-convention */
/**
 * htmlFormatter.ts
 *
 * Thin wrapper around js-beautify's HTML formatter.  The HTML beautifier
 * formats `<script>` and `<style>` contents by default; we forward the
 * user's indent settings explicitly through `js` and `css` sub-options so
 * the embedded indentation matches the surrounding HTML.
 */

import { html_beautify, type HTMLBeautifyOptions } from 'js-beautify';
import { VOID_ELEMENTS } from '../../../shared/constants';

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
 * SilverStripe templates use `<% … %>` block tags and `<%-- … --%>`
 * comments — both share the ERB token shape (anything between `<%` and
 * `%>` is opaque).  js-beautify's erb tokeniser is applied at *every*
 * formatting level — HTML, JS sub-formatter, and CSS sub-formatter —
 * so an SS tag dropped inside a `<script>` block survives the JS pass
 * intact instead of being mis-tokenised as `< ! --…-- >` (which is what
 * happened when we used HTML-comment placeholders under
 * `templating: ['django']`).
 *
 * The upstream effect of this choice is that **the tokenizer no longer
 * needs to protect SS block tags or comments** — they pass through
 * js-beautify untouched.  Only variables that could be re-wrapped or
 * mis-tokenised in unusual contexts are still protected (see
 * `tokenizer.ts`).  Bare `$Variable` expressions are valid JavaScript
 * identifiers so they also survive js-beautify natively.
 *
 * The `js` and `css` sub-format options carry the user's indent
 * settings into the embedded language formatters so `<script>` /
 * `<style>` contents indent with the same tab/space choice.
 */
export function formatHtml(source: string, options: HtmlFormatOptions): string {
  const indentChar = options.useTabs ? '\t' : ' ';
  const indentSize = options.useTabs ? 1 : options.indentSize;

  // js-beautify supports nested option objects keyed by language name. By
  // forwarding our indent settings into the `js` block explicitly (rather
  // than relying on `html_beautify` to inherit them) we make sure that JS
  // inside `<script>` always honours the user's tab/space choice;
  // `applySSIndentation` then layers SS-block depth on top of the
  // indentation js-beautify produced.
  //
  // `max_preserve_newlines: 10` (js-beautify's own default) keeps up to
  // ~9 consecutive blank lines inside `<script>` so authoring-style
  // section breaks survive formatting.  At the HTML level we keep the
  // tighter `2` (= up to one blank line) the user originally requested
  // via `silverstripe.format.preserveNewlines`.
  const embeddedSubFormatOptions = {
    indent_size: indentSize,
    indent_char: indentChar,
    preserve_newlines: options.preserveNewlines,
    max_preserve_newlines: options.preserveNewlines ? 10 : 0,
    end_with_newline: false,
  };

  // The published `HTMLBeautifyOptions` type omits `js` / `css` sub-objects
  // even though the runtime supports them — see js-beautify docs.  Cast
  // through `unknown` to satisfy TypeScript while keeping the runtime keys.
  //
  // `content_unformatted: ['style']` tells js-beautify to treat each
  // `<style>` body as opaque text — neither the HTML formatter nor the
  // CSS sub-formatter touches it.  This is the fix for the "CSS selector
  // glued onto `<% if … %>`" bug: js-beautify's CSS tokeniser can't
  // tell that an opaque ERB token and a CSS selector on separate lines
  // shouldn't be merged, so we don't let it try.  `applySSIndentation`
  // still walks the file and handles SS depth tracking for blocks that
  // wrap or appear inside `<style>`; non-SS lines inside `<style>` are
  // preserved verbatim (see `ssFormatter.ts`).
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
    content_unformatted: ['style'],
    js: embeddedSubFormatOptions,
  } as unknown as HTMLBeautifyOptions;

  return html_beautify(source, beautifyOptions);
}
