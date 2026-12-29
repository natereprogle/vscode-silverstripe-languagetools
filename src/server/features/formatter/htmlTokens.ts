/**
 * htmlTokens.ts
 *
 * Locates HTML tags, comments and raw-text bodies in a template so the
 * formatter knows which SilverStripe tags are structural (between elements)
 * and which sit inside an attribute or a raw body.
 */

import { VOID_ELEMENTS } from '../../../shared/constants';
import { maskSilverStripe } from '../../util/embeddedRegions';

export interface HtmlToken {
  /** `raw` is the body of `<script>`, `<style>`, `<pre>` or `<textarea>`. */
  kind: 'open' | 'close' | 'void' | 'comment' | 'raw';
  name: string;
  start: number;
  end: number;
}

const HTML_RE = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const RAW_ELEMENTS = new Set(['script', 'style', 'pre', 'textarea']);

export function scanHtml(source: string): HtmlToken[] {
  // Masking keeps offsets, and stops `<% if $A > 1 %>` from ending a tag.
  const masked = maskSilverStripe(source);
  const re = new RegExp(HTML_RE);
  const tokens: HtmlToken[] = [];

  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    const start = m.index;
    const end = re.lastIndex;
    if (m[2] === undefined) {
      tokens.push({ kind: 'comment', name: '', start, end });
      continue;
    }
    const name = m[2].toLowerCase();
    if (m[1]) {
      tokens.push({ kind: 'close', name, start, end });
      continue;
    }
    if (VOID_ELEMENTS.has(name) || m[3].endsWith('/')) {
      tokens.push({ kind: 'void', name, start, end });
      continue;
    }
    tokens.push({ kind: 'open', name, start, end });
    if (RAW_ELEMENTS.has(name)) {
      const length = masked.slice(end).search(new RegExp(`</${name}\\s*>`, 'i'));
      const rawEnd = length === -1 ? masked.length : end + length;
      tokens.push({ kind: 'raw', name, start: end, end: rawEnd });
      re.lastIndex = rawEnd;
    }
  }
  return tokens;
}
