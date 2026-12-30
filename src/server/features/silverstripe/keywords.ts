/**
 * keywords.ts
 *
 * Metadata for SilverStripe template keywords offered via completion and
 * hover. Pure data + lookup helpers — no LSP dependency, so this module is
 * usable from tests without any harness.
 */

/** A keyword, or a snippet built from several, as offered to the user. */
export interface SilverStripeTagDefinition {
  /**
   * The primary keyword string shown in the completion list (e.g. `'if'`,
   * `'loop'`, `'require css'`). Multi-word keywords like `'if else'`
   * represent composite snippets that insert a full block pair.
   */
  keyword: string;
  /** Short description shown in the completion item's detail line. */
  detail: string;
  /** Markdown documentation shown in the completion item's hover panel. */
  documentation: string;
  /**
   * LSP snippet body inserted when the item is accepted. Uses `${N:...}` tab
   * stops. The opening `<% ` prefix is NOT included here — the completion
   * provider supplies it as part of the trigger context.
   */
  snippet: string;
  /**
   * Lexicographic sort key. Uses a zero-padded numeric prefix (`'00-if'`,
   * `'01-if-else'`) so authoring-frequency order beats alphabetical order in
   * the completion list.
   */
  sortText: string;
  /** SilverStripe needs it directly after `<%`. */
  noSpace?: boolean;
}

/** Every keyword and snippet.  `sortText` decides the order in which they are offered. */
export const SILVERSTRIPE_TAG_DEFINITIONS: readonly SilverStripeTagDefinition[] = [
  {
    keyword: 'if',
    detail: 'SilverStripe conditional block',
    documentation:
      'Evaluate a condition and render the nested block when it resolves truthy. Close it with `<% end_if %>`.',
    snippet: 'if ${1:$Condition} %>\n\t$0\n<% end_if %>',
    sortText: '00-if',
  },
  {
    keyword: 'if else',
    detail: 'SilverStripe conditional block',
    documentation:
      'Create an `if` / `else` pair and close the block with `<% end_if %>`.',
    snippet: 'if ${1:$Condition} %>\n\t$2\n<% else %>\n\t$0\n<% end_if %>',
    sortText: '01-if-else',
  },
  {
    keyword: 'loop',
    detail: 'SilverStripe loop block',
    documentation:
      'Iterate over a list value such as `$Fields` or `$Actions`. Close it with `<% end_loop %>`.',
    snippet: 'loop ${1:$Items} %>\n\t$0\n<% end_loop %>',
    sortText: '02-loop',
  },
  {
    keyword: 'with',
    detail: 'SilverStripe scope block',
    documentation:
      'Change the active scope for nested lookups. Close it with `<% end_with %>`.',
    snippet: 'with ${1:$Value} %>\n\t$0\n<% end_with %>',
    sortText: '03-with',
  },
  {
    keyword: 'cached',
    detail: 'SilverStripe cache block',
    documentation:
      'Cache the rendered output for the given key(s). Close it with `<% end_cached %>`.',
    snippet: 'cached ${1:$CacheKey} %>\n\t$0\n<% end_cached %>',
    sortText: '04-cached',
  },
  {
    keyword: 'uncached',
    detail: 'SilverStripe uncached block',
    documentation:
      'Render a nested region outside the surrounding cache context. Close it with `<% end_uncached %>`.',
    snippet: 'uncached %>\n\t$0\n<% end_uncached %>',
    sortText: '05-uncached',
  },
  {
    keyword: 'include',
    detail: 'SilverStripe include directive',
    documentation:
      'Render another template, optionally passing named arguments such as `Title=$Title`.',
    snippet: 'include ${1:TemplateName} %>',
    sortText: '06-include',
  },
  {
    keyword: 'require css',
    detail: 'SilverStripe require directive',
    documentation: 'Require a stylesheet asset for the current response.',
    snippet: 'require css(${1:"app/client/styles/site.css"}) %>',
    sortText: '07-require-css',
  },
  {
    keyword: 'require javascript',
    detail: 'SilverStripe require directive',
    documentation: 'Require a JavaScript asset for the current response.',
    snippet: 'require javascript(${1:"app/client/dist/app.js"}) %>',
    sortText: '08-require-javascript',
  },
  {
    keyword: 'require themedCSS',
    detail: 'SilverStripe require directive',
    documentation:
      'Require a stylesheet from the active theme by name, without its folder or `.css`.',
    snippet: 'require themedCSS(${1:"site"}) %>',
    sortText: '08-require-themed-css',
  },
  {
    keyword: 'require themedJavascript',
    detail: 'SilverStripe require directive',
    documentation:
      'Require a script from the active theme by name, without its folder or `.js`.',
    snippet: 'require themedJavascript(${1:"site"}) %>',
    sortText: '08-require-themed-javascript',
  },
  {
    keyword: 't',
    detail: 'SilverStripe translation',
    documentation:
      'Print a translated string from `lang/*.yml`, or the default text when there is none. Values fill `{placeholders}` in the text: `<%t App\\Page.HELLO "Hello {name}" name=$Name %>`. There is no space between `<%` and `t`.',
    snippet: 't ${1:Page.KEY} "${2:Default text}" %>',
    sortText: '08-t',
    noSpace: true,
  },
  {
    keyword: 'base_tag',
    detail: 'SilverStripe base tag',
    documentation: 'Print the `<base>` tag that makes relative links work. Goes in `<head>`.',
    snippet: 'base_tag %>',
    sortText: '08-u-base-tag',
  },
  {
    keyword: 'else',
    detail: 'SilverStripe conditional branch',
    documentation: 'Fallback branch within an `if` block.',
    snippet: 'else %>',
    sortText: '09-else',
  },
  {
    keyword: 'else_if',
    detail: 'SilverStripe conditional branch',
    documentation: 'Additional conditional branch within an `if` block.',
    snippet: 'else_if ${1:$Condition} %>',
    sortText: '10-else-if',
  },
  {
    keyword: 'end_if',
    detail: 'SilverStripe closing tag',
    documentation: 'Close the current `if` block.',
    snippet: 'end_if %>',
    sortText: '11-end-if',
  },
  {
    keyword: 'end_loop',
    detail: 'SilverStripe closing tag',
    documentation: 'Close the current `loop` block.',
    snippet: 'end_loop %>',
    sortText: '12-end-loop',
  },
  {
    keyword: 'end_with',
    detail: 'SilverStripe closing tag',
    documentation: 'Close the current `with` block.',
    snippet: 'end_with %>',
    sortText: '13-end-with',
  },
  {
    keyword: 'end_cached',
    detail: 'SilverStripe closing tag',
    documentation: 'Close the current `cached` block.',
    snippet: 'end_cached %>',
    sortText: '14-end-cached',
  },
  {
    keyword: 'end_uncached',
    detail: 'SilverStripe closing tag',
    documentation: 'Close the current `uncached` block.',
    snippet: 'end_uncached %>',
    sortText: '15-end-uncached',
  },
];

// Multi-word keywords like 'if else' and 'require css' are composite snippets,
// not individual constructs — exclude them from the lookup table so callers
// only retrieve definitions for single keyword tokens that the user typed.
const SILVERSTRIPE_TAG_LOOKUP = new Map(
  SILVERSTRIPE_TAG_DEFINITIONS
    .filter((definition) => !definition.keyword.includes(' '))
    .map((definition) => [definition.keyword, definition])
);

/**
 * Look up a {@link SilverStripeTagDefinition} by its single-word keyword.
 *
 * @param {string} keyword - The keyword as written in the tag, e.g. `loop`.
 * @returns {SilverStripeTagDefinition | undefined} The matching definition, or
 *   `undefined` if not found.  Multi-word keywords (e.g. `'if else'`) are intentionally
 *   not in the lookup table and always return `undefined`.
 */
export function findSilverStripeTagDefinition(
  keyword: string
): SilverStripeTagDefinition | undefined {
  return SILVERSTRIPE_TAG_LOOKUP.get(keyword);
}
