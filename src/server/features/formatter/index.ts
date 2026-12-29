/**
 * formatter/index.ts
 *
 * The complete formatting pipeline:
 *
 *   1. Normalise line endings to LF.
 *   2. Take out `<script>` and `<style>` bodies.
 *   3. (Optional) move SilverStripe block tags onto their own lines.
 *   4. Run js-beautify, which treats `<% … %>` as opaque text.
 *   5. Realign multi-line tags, then re-indent for open SilverStripe blocks.
 *   6. Format the script and style bodies and put them back.
 *   7. Fix the trailing newline and restore CRLF if the original used it.
 */

import { extractCode, restoreCode } from './embeddedCode';
import { formatHtml, type HtmlFormatOptions } from './htmlFormatter';
import { applySSIndentation, normalizeBlockTags, realignMultilineTags } from './ssFormatter';

export interface FormatterOptions extends HtmlFormatOptions {
  /** When true, control-block tags inline with content are moved to their own lines first. */
  controlBlocksOnOwnLine: boolean;
}

export function format(source: string, options: FormatterOptions): string {
  if (source.trim() === '') {
    return source;
  }

  const hadCRLF = source.includes('\r\n');
  let text = hadCRLF ? source.replace(/\r\n/g, '\n') : source;

  const { html, bodies } = extractCode(text);
  text = html;
  if (options.controlBlocksOnOwnLine) {
    text = normalizeBlockTags(text);
  }

  text = realignMultilineTags(text, formatHtml(text, options));
  text = applySSIndentation(text, options.useTabs ? '\t' : ' '.repeat(options.indentSize));
  text = restoreCode(text, bodies, options);
  text = text.replace(/\n+$/, '') + (options.endWithNewline ? '\n' : '');

  return hadCRLF ? text.replace(/\n/g, '\r\n') : text;
}

export type { HtmlFormatOptions } from './htmlFormatter';
