/**
 * embeddedRegions.ts
 *
 * Determine the embedded language mode (HTML / CSS / JavaScript /
 * SilverStripe) at a given character offset inside a SilverStripe template,
 * and produce "virtual" documents that preserve offsets so each language
 * service can parse its slice of the file without ever seeing SilverStripe
 * syntax errors.
 *
 * Everything in this file is pure — no LSP types, no I/O. It is consumed by
 * both the embedded mode service and the auto-close decision logic.
 */

/**
 * Where the cursor is relative to SilverStripe and HTML syntax.
 *
 * - `'html'`                - Inside plain HTML content (no embedded region).
 * - `'css'`                 - Inside a `<style>` block.
 * - `'javascript'`          - Inside a `<script>` block.
 * - `'silverstripe'`        - Inside a `<% ... %>` block tag or variable.
 * - `'silverstripe-comment'`- Inside a `<%-- ... --%>` template comment.
 */
export type EmbeddedLanguageMode =
  | 'html'
  | 'css'
  | 'javascript'
  | 'silverstripe'
  | 'silverstripe-comment';

/**
 * Internal state of the SilverStripe-only character scanner.  `html` here
 * just means "not inside `<% %>` or `<%-- --%>`".
 */
type SilverStripeState = 'html' | 'silverstripe' | 'silverstripe-comment';

/** Languages that have a dedicated embedded language service in the LSP. */
export type HostLanguageMode = 'html' | 'css' | 'javascript';

/**
 * Shared and global, so `lastIndex` must be reset before each use.
 *
 * Matches an opening or closing tag. Group 1 is its name.
 */
const EMBEDDED_TAG_PATTERN = /<\/?(script|style)\b[^>]*>/gi;

/**
 * Resolve the {@link EmbeddedLanguageMode} active at `offset`.
 *
 * Two-step approach:
 * 1. Check whether the cursor is inside a `<% %>` or `<%-- --%>` first — any
 *    `<script>` / `<style>` *text* inside an SS block must NOT be treated as
 *    a real embedded region.
 * 2. Otherwise, scan the SS-masked source for a containing `<script>` /
 *    `<style>` boundary.
 *
 * @param {string} source - The template.
 * @param {number} offset - The offset to look at. Brought within the text if it is
 *   outside.
 * @returns {EmbeddedLanguageMode} The language at that offset.
 */
export function getLanguageModeAtOffset(
  source: string,
  offset: number
): EmbeddedLanguageMode {
  const clampedOffset = clampOffset(source, offset);
  const ssState = getSilverStripeStateAtOffset(source, clampedOffset);
  if (ssState !== 'html') {
    return ssState;
  }
  return getHostLanguageModeAtOffset(maskSilverStripe(source), clampedOffset);
}

/**
 * Build a virtual document (same length as `source`) that contains only the
 * embedded `language` content; everything else is whitespace.
 *
 * Offsets are preserved so the language services can return ranges that
 * translate one-to-one back into the real document.
 *
 * @param {string} source - The template.
 * @param {HostLanguageMode} language - The language to keep.
 * @returns {string} The text for that language's service.
 */
export function buildVirtualDocumentContent(
  source: string,
  language: HostLanguageMode
): string {
  // HTML is all that is left after masking. The others are inside tags.
  const masked = maskSilverStripe(source);
  if (language === 'html') {
    return masked;
  }

  // Start with nothing but blanks, and copy the contents of each matching tag into it.
  const result = createBlankBuffer(masked);
  const targetTag = language === 'css' ? 'style' : 'script';
  let regionStart: number | null = null;
  let match: RegExpExecArray | null;

  EMBEDDED_TAG_PATTERN.lastIndex = 0;
  while ((match = EMBEDDED_TAG_PATTERN.exec(masked)) !== null) {
    const tagName = match[1].toLowerCase();
    const tagText = match[0];
    const tagStart = match.index;
    const tagEnd = EMBEDDED_TAG_PATTERN.lastIndex;
    const isClosingTag = tagText.startsWith('</');
    const isSelfClosingTag = tagText.endsWith('/>');

    // A `<style>` is of no interest when looking for scripts, and the other way round.
    if (tagName !== targetTag) {
      continue;
    }

    // The contents start after an opening tag.
    if (!isClosingTag && !isSelfClosingTag) {
      regionStart = tagEnd;
      continue;
    }

    // And end before its closing tag.
    if (isClosingTag && regionStart !== null) {
      copyRange(masked, result, regionStart, tagStart);
      regionStart = null;
    }
  }

  // Unterminated final region: copy to EOF.
  if (regionStart !== null) {
    copyRange(masked, result, regionStart, masked.length);
  }

  return result.join('');
}

/**
 * Mask every character inside SilverStripe tokens with whitespace while
 * keeping `\n`, `\r`, and `\t` intact (so line / column numbers do not
 * shift).  Useful for any consumer that needs to scan for HTML / CSS / JS
 * structure without being confused by SilverStripe syntax.
 *
 * @param {string} source - The template.
 * @returns {string} A text of the same length, with blanks for SilverStripe.
 */
export function maskSilverStripe(source: string): string {
  // Go through the text once, always knowing what the current character is part of.
  let result = '';
  let index = 0;
  let state: SilverStripeState = 'html';

  while (index < source.length) {
    if (state === 'html') {
      // A comment starts with `<%` too, so check for it first.
      if (source.startsWith('<%--', index)) {
        result += '    ';
        state = 'silverstripe-comment';
        index += 4;
        continue;
      }
      if (source.startsWith('<%', index)) {
        result += '  ';
        state = 'silverstripe';
        index += 2;
        continue;
      }
      result += source[index];
      index += 1;
      continue;
    }

    if (state === 'silverstripe-comment') {
      if (source.startsWith('--%>', index)) {
        result += '    ';
        state = 'html';
        index += 4;
        continue;
      }
      result += blankCharacter(source[index]);
      index += 1;
      continue;
    }

    // state === 'silverstripe'
    if (source.startsWith('%>', index)) {
      result += '  ';
      state = 'html';
      index += 2;
      continue;
    }
    result += blankCharacter(source[index]);
    index += 1;
  }

  return result;
}

// ─── internals ───────────────────────────────────────────────────────────────

/**
 * The same scan as {@link maskSilverStripe}, stopping at `offset`.
 *
 * @param {string} source - The template.
 * @param {number} offset - Where to stop.
 * @returns {SilverStripeState} What the character at `offset` is part of.
 */
function getSilverStripeStateAtOffset(
  source: string,
  offset: number
): SilverStripeState {
  let index = 0;
  let state: SilverStripeState = 'html';

  while (index < offset) {
    if (state === 'html') {
      if (source.startsWith('<%--', index)) {
        state = 'silverstripe-comment';
        index += 4;
        continue;
      }
      if (source.startsWith('<%', index)) {
        state = 'silverstripe';
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }
    if (state === 'silverstripe-comment') {
      if (source.startsWith('--%>', index)) {
        state = 'html';
        index += 4;
        continue;
      }
      index += 1;
      continue;
    }
    if (source.startsWith('%>', index)) {
      state = 'html';
      index += 2;
      continue;
    }
    index += 1;
  }
  return state;
}

/**
 * Follows `<script>` and `<style>` tags up to `offset`.  Inside such a tag itself, the
 * language is still HTML.
 *
 * @param {string} maskedSource - The template with SilverStripe masked.
 * @param {number} offset - The offset to look at.
 * @returns {HostLanguageMode} The language at that offset.
 */
function getHostLanguageModeAtOffset(
  maskedSource: string,
  offset: number
): HostLanguageMode {
  let mode: HostLanguageMode = 'html';
  let match: RegExpExecArray | null;

  EMBEDDED_TAG_PATTERN.lastIndex = 0;
  while ((match = EMBEDDED_TAG_PATTERN.exec(maskedSource)) !== null) {
    const tagStart = match.index;
    const tagEnd = EMBEDDED_TAG_PATTERN.lastIndex;
    // Later tags make no difference.
    if (tagStart >= offset) {
      break;
    }
    // Inside the tag itself.
    if (offset <= tagEnd) {
      return 'html';
    }
    const tagName = match[1].toLowerCase();
    const tagText = match[0];
    const isClosingTag = tagText.startsWith('</');
    const nextMode: HostLanguageMode =
      tagName === 'style' ? 'css' : 'javascript';
    // An opening tag starts its language, and the matching closing tag returns to HTML.
    if (!isClosingTag && !tagText.endsWith('/>')) {
      mode = nextMode;
      continue;
    }
    if (isClosingTag && mode === nextMode) {
      mode = 'html';
    }
  }
  return mode;
}

/**
 * A space, except for characters that decide line and column numbers.
 *
 * @param {string} character - One character.
 * @returns {string} The same character, or a space.
 */
function blankCharacter(character: string): string {
  return character === '\n' || character === '\r' || character === '\t'
    ? character
    : ' ';
}

/**
 * Blanks a text.
 *
 * @param {string} source - The text.
 * @returns {string[]} One entry for each UTF-16 unit, so that offsets still fit.
 */
function createBlankBuffer(source: string): string[] {
  // Not `[...source]`, which would count an emoji as one character.
  return source.split('').map(blankCharacter);
}

/**
 * Copies part of a text into a buffer, at the same offsets.
 *
 * @param {string} source - The text to copy from.
 * @param {string[]} buffer - The buffer, which is changed.
 * @param {number} start - Where to start.
 * @param {number} end - Where to stop, not included.
 * @returns {void} Nothing.
 */
function copyRange(
  source: string,
  buffer: string[],
  start: number,
  end: number
): void {
  for (let index = start; index < end; index += 1) {
    buffer[index] = source[index];
  }
}

/**
 * Brings an offset within a text.
 *
 * @param {string} source - The text.
 * @param {number} offset - Any number.
 * @returns {number} The nearest offset that exists, where the end of the text counts as
 *   one.
 */
function clampOffset(source: string, offset: number): number {
  return Math.max(0, Math.min(offset, source.length));
}
