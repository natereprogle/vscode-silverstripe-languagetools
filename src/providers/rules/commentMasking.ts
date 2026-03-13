/**
 * commentMasking.ts
 *
 * Utilities for masking comment content while preserving string length and
 * original offsets.  This lets regex-based rules ignore comments without
 * breaking diagnostic position mapping.
 */

/**
 * Replace all non-newline characters with spaces so offsets and line breaks
 * stay stable.
 */
function blankPreserveNewlines(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/**
 * Mask SilverStripe template comments (`<%-- ... --%>`) and HTML comments
 * (`<!-- ... -->`) using spaces while preserving offsets/newlines.
 */
export function maskCommentsPreservingOffsets(source: string): string {
  let masked = source.replace(/<%--[\s\S]*?--%>/g, blankPreserveNewlines);
  masked = masked.replace(/<!--[\s\S]*?-->/g, blankPreserveNewlines);
  return masked;
}