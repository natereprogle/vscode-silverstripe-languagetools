/**
 * htmlTokens.ts
 *
 * Locates HTML tags, comments and raw-text bodies in a template so the
 * formatter knows which SilverStripe tags are structural (between elements)
 * and which sit inside an attribute or a raw body.
 */

import { VOID_ELEMENTS } from '../../../shared/constants';
import { maskSilverStripe } from '../../util/embeddedRegions';

/** A tag, a comment, or the contents of an element that is not parsed as HTML. */
export interface HtmlToken {
  /** `raw` is the body of `<script>`, `<style>`, `<pre>` or `<textarea>`. */
  kind: 'open' | 'close' | 'void' | 'comment' | 'raw';
  /** Lower-case element name.  Empty for a comment. */
  name: string;
  start: number;
  end: number;
}

/**
 * A comment or a tag.  For a tag, group 1 is `/` when it closes, group 2 the name, and
 * group 3 the attributes, where a quoted `>` does not end the tag.
 */
const HTML_RE = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
/** Elements whose contents are text and not tags. */
const RAW_ELEMENTS = new Set(['script', 'style', 'pre', 'textarea']);

/**
 * Finds the HTML tokens in a template.
 *
 * @param {string} source - Text of the template.
 * @returns {HtmlToken[]} The tokens, in document order.  They never overlap.
 */
export function scanHtml(source: string): HtmlToken[] {
  // Masking keeps offsets, and stops `<% if $A > 1 %>` from ending a tag.
  const masked = maskSilverStripe(source);
  // A copy, because the loop below moves its position.
  const re = new RegExp(HTML_RE);
  const tokens: HtmlToken[] = [];

  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    const start = m.index;
    const end = re.lastIndex;
    // No name means that the first half of the regex matched: a comment.
    if (m[2] === undefined) {
      tokens.push({ kind: 'comment', name: '', start, end });
      continue;
    }
    const name = m[2].toLowerCase();
    if (m[1]) {
      tokens.push({ kind: 'close', name, start, end });
      continue;
    }
    // `<br>` and `<use />` have no contents or closing tag.
    if (VOID_ELEMENTS.has(name) || m[3].endsWith('/')) {
      tokens.push({ kind: 'void', name, start, end });
      continue;
    }
    tokens.push({ kind: 'open', name, start, end });
    // Everything up to `</script>` is one token, even if it looks like tags.  Without a
    // closing tag, that is the rest of the file.
    if (RAW_ELEMENTS.has(name)) {
      const length = masked.slice(end).search(new RegExp(`</${name}\\s*>`, 'i'));
      const rawEnd = length === -1 ? masked.length : end + length;
      tokens.push({ kind: 'raw', name, start: end, end: rawEnd });
      // Continue at the closing tag.
      re.lastIndex = rawEnd;
    }
  }
  return tokens;
}
