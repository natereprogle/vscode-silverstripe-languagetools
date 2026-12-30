/**
 * commentMasking.ts
 *
 * Mask comment / opaque-region content with spaces while preserving string
 * length and newline positions.  Lets regex-based rules ignore those regions
 * without breaking diagnostic position mapping.
 */

/**
 * Replaces everything but line breaks with spaces.
 *
 * @param {string} text - A comment, with its markers.
 * @returns {string} Text of the same length, with its line breaks in the same places.
 */
function blankPreserveNewlines(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/**
 * Mask SilverStripe template comments (`<%-- ... --%>`) and HTML comments
 * (`<!-- ... -->`).
 *
 * @param {string} source - Text of the template.
 * @returns {string} The template with its comments blank and every offset unchanged.
 */
export function maskCommentsPreservingOffsets(source: string): string {
  // Template comments first: they may hold half an HTML comment.
  let masked = source.replace(/<%--[\s\S]*?--%>/g, blankPreserveNewlines);
  masked = masked.replace(/<!--[\s\S]*?-->/g, blankPreserveNewlines);
  return masked;
}
