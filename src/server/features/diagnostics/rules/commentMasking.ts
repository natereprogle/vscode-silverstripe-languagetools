/**
 * commentMasking.ts
 *
 * Mask comment / opaque-region content with spaces while preserving string
 * length and newline positions.  Lets regex-based rules ignore those regions
 * without breaking diagnostic position mapping.
 */

function blankPreserveNewlines(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/**
 * Mask SilverStripe template comments (`<%-- ... --%>`) and HTML comments
 * (`<!-- ... -->`).
 */
export function maskCommentsPreservingOffsets(source: string): string {
  let masked = source.replace(/<%--[\s\S]*?--%>/g, blankPreserveNewlines);
  masked = masked.replace(/<!--[\s\S]*?-->/g, blankPreserveNewlines);
  return masked;
}
