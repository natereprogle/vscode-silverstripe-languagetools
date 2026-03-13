/**
 * tokenizer.ts
 *
 * Handles the "protect → format → restore" pipeline for SilverStripe templates.
 *
 * Strategy:
 *   1. Scan the source for SilverStripe tokens (comments, block tags, variables).
 *   2. Replace each token with a safe HTML placeholder that the HTML formatter
 *      (js-beautify) will leave untouched.
 *   3. After HTML formatting, restore the placeholders back to the original tokens.
 *
 * Placeholder formats:
 *   - SS comments  <%-- ... --%>   →  <!-- __SSCMT_N__ -->
 *   - SS block tags <% ... %>      →  <!-- __SSBLK_N__ -->
 *   - SS variables  $Var.Method()  →  __SSVAR_N__
 *
 * HTML comment placeholders ensure block-level tags stay on their own lines.
 * Variable placeholders are plain alphanumeric so they survive inside attribute values.
 */

export interface ProtectionResult {
  /** The source with all SilverStripe tokens replaced by safe placeholders. */
  protected: string;
  /** Map from placeholder key → original SilverStripe token. */
  restoreMap: Map<string, string>;
}

/**
 * Regex that matches a full SilverStripe variable expression, including:
 *   $Identifier
 *   $Identifier.Property
 *   $Identifier.Method("arg", 'arg2', 42)
 *   $Up.Title
 *   $Top.Link.Method("arg").Property
 *
 * Note: argument content stops at the first unescaped `)`.  Nested parens are
 * not supported (documenting known limitation).
 */
const SS_VARIABLE_RE =
  /\$[A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*(?:\([^)]*\))?))*(?:\([^)]*\))?/g;

/**
 * Regex matching a SilverStripe template comment.  Must be tested before
 * SS_BLOCK_RE because <%-- starts with <%.
 */
const SS_COMMENT_RE = /<%--[\s\S]*?--%>/g;

/**
 * Regex matching a SilverStripe block tag.  Lazily stops at the first %>.
 * Complex `<% if ... %>` with `%>` inside strings are a known limitation.
 */
const SS_BLOCK_RE = /<%[\s\S]*?%>/g;

/** Unique sentinel prefix.  Chosen to be extremely unlikely in real templates. */
const SENTINEL = '__SS';

/**
 * Replace all SilverStripe tokens in `source` with HTML-safe placeholders.
 * Returns the modified source and a map for later restoration.
 *
 * @param source - The raw SilverStripe template text.
 * @returns A {@link ProtectionResult} containing the placeholder-substituted
 *   string and the map needed by {@link restore} to put tokens back.
 *
 * @remarks
 * **Order matters**: SS comments (`<%-- … --%>`) are replaced before SS block
 * tags (`<% … %>`).  This is because the comment opener `<%--` starts with `<%`,
 * so if block tags were replaced first the comment opener would match as a block
 * tag, corrupting the comment body.  Comments must win the race.
 */
export function protect(source: string): ProtectionResult {
  const restoreMap = new Map<string, string>();
  let counter = 0;

  /**
   * Creates a unique placeholder key and records the original token.
   * The optional `wrapInComment` parameter controls whether the placeholder
   * is wrapped in an HTML comment (safe for text/flow context) or returned
   * bare (safe for attribute-value context).
   */
  function makeKey(original: string, type: 'CMT' | 'BLK' | 'VAR'): string {
    const key = `${SENTINEL}${type}_${counter++}__`;
    restoreMap.set(key, original);
    return key;
  }

  // Step 1 - replace SS comments first (<%-- starts with <%, so order matters).
  let result = source.replace(SS_COMMENT_RE, (match) => {
    const key = makeKey(match, 'CMT');
    return `<!-- ${key} -->`;
  });

  // Step 2 - replace SS block tags.
  result = result.replace(SS_BLOCK_RE, (match) => {
    const key = makeKey(match, 'BLK');
    return `<!-- ${key} -->`;
  });

  // Step 3 - replace SS variable expressions.
  // Variables may appear in text nodes or inside HTML attribute values.
  // The placeholder must be valid in both contexts, so we avoid < > & chars.
  result = result.replace(SS_VARIABLE_RE, (match) => {
    const key = makeKey(match, 'VAR');
    return key;
  });

  return { protected: result, restoreMap };
}

/**
 * Restore all SilverStripe tokens in `source` using the provided map.
 * Handles both comment-wrapped and bare placeholders.
 *
 * @param source     - The formatted string containing placeholder tokens.
 * @param restoreMap - The map produced by {@link protect}, mapping each
 *   placeholder key to its original SilverStripe token.
 * @returns The source with every placeholder replaced by its original token.
 */
export function restore(source: string, restoreMap: Map<string, string>): string {
  let result = source;

  // Restore comment-wrapped SS comment placeholders: <!-- __SSCMT_N__ -->
  // eslint-disable-next-line @typescript-eslint/naming-convention
  result = result.replace(/<!-- (__SSCMT_\d+__) -->/g, (_, key: string) => {
    return restoreMap.get(key) ?? `<!-- ${key} -->`;
  });

  // Restore comment-wrapped SS block-tag placeholders: <!-- __SSBLK_N__ -->
  // eslint-disable-next-line @typescript-eslint/naming-convention
  result = result.replace(/<!-- (__SSBLK_\d+__) -->/g, (_, key: string) => {
    return restoreMap.get(key) ?? `<!-- ${key} -->`;
  });

  // Restore bare variable placeholders: __SSVAR_N__
  result = result.replace(/__SSVAR_\d+__/g, (key: string) => {
    return restoreMap.get(key) ?? key;
  });

  return result;
}

/**
 * Returns `true` when `source` contains no un-restored placeholders.
 *
 * @param source - A template string that has been through {@link restore}.
 * @returns `true` if no `__SS(CMT|BLK|VAR)_N__` sentinel patterns remain.
 */
export function isFullyRestored(source: string): boolean {
  return !/__SS(?:CMT|BLK|VAR)_\d+__/.test(source);
}
