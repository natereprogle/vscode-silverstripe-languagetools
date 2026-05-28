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

/**
 * Mask the contents of `<script>` and `<style>` blocks in addition to
 * comments.  Use this where the rule scans for SilverStripe tags and must
 * not be fooled by `"<% end_if %>"` appearing as a JS / CSS string literal.
 *
 * The tag boundaries themselves are kept intact so the caller can still
 * inspect attribute context if needed.
 */
export function maskCommentsAndEmbeddedHosts(source: string): string {
  let masked = maskCommentsPreservingOffsets(source);

  const tagRe = /<(script|style)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  masked = masked.replace(tagRe, (full, _name, body: string) => {
    const openLen = full.indexOf(body);
    const closeLen = full.length - openLen - body.length;
    return (
      full.slice(0, openLen) +
      blankPreserveNewlines(body) +
      full.slice(openLen + body.length, openLen + body.length + closeLen)
    );
  });

  return masked;
}
