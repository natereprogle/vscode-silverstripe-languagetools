/**
 * constants.ts
 *
 * Shared constants used by both the language-server features and the
 * extension client.
 */

/**
 * The set of HTML void elements — tags that are self-closing and never have
 * a matching closing tag (e.g. `<br>`, `<img>`).
 *
 * Used by:
 *  - `server/features/formatter/htmlFormatter.ts`  → passed to js-beautify's
 *    `void_elements` option so wrap/indent logic doesn't expect a closer.
 *  - `server/features/formatter/ssFormatter.ts`    → skipped when tracking
 *    open HTML tags during the SS indent pass.
 *  - `server/features/autoClose/decideAutoClose.ts` → never auto-close a void
 *    element when the user types `>`.
 */
export const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'keygen',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/**
 * The `source` field used for every diagnostic produced by this extension.
 * Displayed in the Problems panel next to each diagnostic.
 */
export const DIAGNOSTIC_SOURCE = 'silverstripe';

/** The language id contributed by this extension. */
export const SILVERSTRIPE_LANGUAGE_ID = 'silverstripe';
