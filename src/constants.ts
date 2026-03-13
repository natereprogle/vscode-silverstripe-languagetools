/**
 * constants.ts
 *
 * Shared constants used across multiple modules.
 */

/**
 * The set of HTML void elements - tags that are self-closing and must never
 * have a matching closing tag (e.g. `<br>`, `<img>`).
 *
 * Used by:
 *  - `formatter/htmlFormatter.ts`  - passed to js-beautify's `void_elements` option
 *  - `formatter/ssFormatter.ts`    - skipped when tracking open HTML tags
 *  - `providers/autoCloseTags.ts`  - prevents auto-closing void elements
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
