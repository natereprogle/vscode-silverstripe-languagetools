/**
 * Metadata for a single SilverStripe template keyword, used to populate
 * completion items and hover documentation.
 */
export interface SilverStripeTagDefinition {
  /**
   * The primary keyword string shown in the completion list (e.g. `'if'`,
   * `'loop'`, `'require css'`).  Multi-word keywords like `'if else'` represent
   * a composite snippet that inserts a full block pair.
   */
  keyword: string;
  /** Short description shown in the completion item's detail line. */
  detail: string;
  /** Markdown documentation string shown in the completion item's hover panel. */
  documentation: string;
  /**
   * VS Code snippet body inserted when the item is accepted.  Uses `${N:...}`
   * tab-stop syntax.  The opening `<% ` prefix is NOT included here because the
   * completion provider adds it as part of the trigger context.
   */
  snippet?: string;
  /**
   * Lexicographic sort key used to order items in the completion list.  Uses a
   * zero-padded numeric prefix (e.g. `'00-if'`, `'01-if-else'`) so that the
   * most commonly used keywords appear at the top regardless of alphabetical
   * order.
   */
  sortText?: string;
}

/**
 * The complete list of SilverStripe template keywords offered as completions.
 *
 * @remarks
 * **`sortText` naming convention** — each entry uses a zero-padded two-digit
 * numeric prefix followed by a kebab-case keyword name (e.g. `'00-if'`,
 * `'06-include'`).  This forces VS Code to present items in authoring-frequency
 * order rather than alphabetical order, putting `if` and `loop` before
 * less-common entries like `end_uncached`.
 */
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

// Multi-word keywords like 'if else' and 'require css' cannot be looked up by a
// single keyword token — they are composite snippets, not individual language
// constructs.  Filtering them out ensures the Map only contains entries that can
// be retrieved by the single keyword word the user typed (e.g. 'if', 'require').
const SILVERSTRIPE_TAG_LOOKUP = new Map(
  SILVERSTRIPE_TAG_DEFINITIONS
    .filter((definition) => !definition.keyword.includes(' '))
    .map((definition) => [definition.keyword, definition])
);

/**
 * Look up a {@link SilverStripeTagDefinition} by its single-word keyword.
 *
 * @param keyword - The keyword to search for (e.g. `'if'`, `'loop'`).
 * @returns The matching definition, or `undefined` if not found.  Multi-word
 *   keywords (e.g. `'if else'`) are not in the lookup table and always return
 *   `undefined`.
 */
export function findSilverStripeTagDefinition(
  keyword: string
): SilverStripeTagDefinition | undefined {
  return SILVERSTRIPE_TAG_LOOKUP.get(keyword);
}

/**
 * Return `true` when `token` is a syntactically valid SilverStripe variable
 * reference (e.g. `$Title`, `$Page.Link`, `$Items.First.Title`).
 *
 * @param token - The text token to test.
 * @returns `true` if `token` matches the full SilverStripe variable expression
 *   pattern; `false` otherwise.
 */
export function isSilverStripeVariableReference(token: string): boolean {
  return /^\$[A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*(?:\([^)]*\))?))*(?:\([^)]*\))?$/.test(
    token
  );
}
