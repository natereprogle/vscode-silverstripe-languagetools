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
 */
export function buildVirtualDocumentContent(
  source: string,
  language: HostLanguageMode
): string {
  const masked = maskSilverStripe(source);
  if (language === 'html') {
    return masked;
  }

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

    if (tagName !== targetTag) {
      continue;
    }

    if (!isClosingTag && !isSelfClosingTag) {
      regionStart = tagEnd;
      continue;
    }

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
 * Return the raw text from the most recent `<%` up to `offset`, or
 * `undefined` if the cursor is not inside a `<% ... %>` SS block.
 *
 * Used by the completion provider to decide which keyword snippets are
 * relevant given the typed prefix.
 */
export function getSilverStripeBlockPrefix(
  source: string,
  offset: number
): string | undefined {
  const clampedOffset = clampOffset(source, offset);
  const state = getSilverStripeStateAtOffset(source, clampedOffset);
  if (state !== 'silverstripe') {
    return undefined;
  }
  const blockStart = source.lastIndexOf('<%', clampedOffset);
  if (blockStart === -1) {
    return undefined;
  }
  return source.slice(blockStart, clampedOffset);
}

/**
 * Mask every character inside SilverStripe tokens with whitespace while
 * keeping `\n`, `\r`, and `\t` intact (so line / column numbers do not
 * shift).  Useful for any consumer that needs to scan for HTML / CSS / JS
 * structure without being confused by SilverStripe syntax.
 */
export function maskSilverStripe(source: string): string {
  let result = '';
  let index = 0;
  let state: SilverStripeState = 'html';

  while (index < source.length) {
    if (state === 'html') {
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
    if (tagStart >= offset) {
      break;
    }
    if (offset <= tagEnd) {
      return 'html';
    }
    const tagName = match[1].toLowerCase();
    const tagText = match[0];
    const isClosingTag = tagText.startsWith('</');
    const nextMode: HostLanguageMode =
      tagName === 'style' ? 'css' : 'javascript';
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

function blankCharacter(character: string): string {
  return character === '\n' || character === '\r' || character === '\t'
    ? character
    : ' ';
}

function createBlankBuffer(source: string): string[] {
  return [...source].map(blankCharacter);
}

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

function clampOffset(source: string, offset: number): number {
  return Math.max(0, Math.min(offset, source.length));
}
