/**
 * tokenizer.ts
 *
 * "Protect → format → restore" pipeline for SilverStripe templates.
 *
 * History
 * -------
 * The original implementation wrapped every SS token in an HTML-comment
 * placeholder (`<!-- __SSBLK_N__ -->`) so js-beautify wouldn't reflow
 * them.  That worked for plain HTML, but broke catastrophically when SS
 * tags appeared inside `<script>` blocks: js-beautify's JS sub-formatter
 * re-tokenised the HTML comments as JavaScript (`< ! --…-- >`), the
 * restore step couldn't find them, and the corrupted text leaked into
 * the user's file.
 *
 * Current behaviour
 * -----------------
 * `js-beautify` is now configured with `templating: ['erb']` (see
 * `htmlFormatter.ts`), which makes the beautifier treat anything
 * between `<%` and `%>` as opaque at *every* formatting level — HTML,
 * JS sub-formatter, and CSS sub-formatter.  That covers both:
 *
 *   • `<% if … %>` block tags
 *   • `<%-- … --%>` template comments (they match `<%…%>` because
 *     `--%>` ends with `%>`)
 *
 * Bare `$Variable` expressions are valid JavaScript identifiers, valid
 * inside HTML text and attribute values, and ignored by CSS — they
 * survive js-beautify naturally too.
 *
 * As a result the protect step is effectively a no-op now.  We keep
 * the `protect` / `restore` / `isFullyRestored` surface intact so the
 * pipeline in `index.ts`, downstream tests, and any future call sites
 * keep working unchanged.  If a regression is ever observed in some
 * edge case, this is the file to add token-by-token protection back
 * in — using ERB-shaped placeholders such as `<%# __SSBLK_N__ %>`
 * which the beautifier would also treat as opaque tokens at every
 * level.
 */

export interface ProtectionResult {
  /** The source — unchanged under the current strategy. */
  protected: string;
  /** Map from placeholder key → original SS token text.  Empty today. */
  restoreMap: Map<string, string>;
}

/**
 * Currently a no-op (see file-level comment).  Returns the input
 * unchanged and an empty restore map.  The signature is preserved so
 * the pipeline in `index.ts` and the existing tests keep working.
 */
export function protect(source: string): ProtectionResult {
  return { protected: source, restoreMap: new Map<string, string>() };
}

/**
 * Counterpart to {@link protect}.  Since the current protect step is a
 * no-op, restore is also a no-op for current sources, but it still
 * understands the legacy `<!-- __SSCMT_N__ -->` / `<!-- __SSBLK_N__ -->`
 * / bare `__SSVAR_N__` shapes so any unit test or external caller that
 * hands us a placeholder map can still restore correctly.
 */
export function restore(source: string, restoreMap: Map<string, string>): string {
  if (restoreMap.size === 0) {
    return source;
  }
  let result = source;
  result = result.replace(/<!-- (__SSCMT_\d+__) -->/g, (_, key: string) =>
    restoreMap.get(key) ?? `<!-- ${key} -->`
  );
  result = result.replace(/<!-- (__SSBLK_\d+__) -->/g, (_, key: string) =>
    restoreMap.get(key) ?? `<!-- ${key} -->`
  );
  result = result.replace(/__SSVAR_\d+__/g, (key: string) =>
    restoreMap.get(key) ?? key
  );
  return result;
}

/** `true` when no legacy SS placeholder sentinels remain in `source`. */
export function isFullyRestored(source: string): boolean {
  return !/__SS(?:CMT|BLK|VAR)_\d+__/.test(source);
}
