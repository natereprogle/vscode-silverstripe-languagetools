/**
 * Describes where the cursor is relative to SilverStripe and HTML syntax.
 *
 * - `'html'`               - Inside plain HTML content (not inside any embedded language region).
 * - `'css'`                - Inside a `<style>` block.
 * - `'javascript'`         - Inside a `<script>` block.
 * - `'silverstripe'`       - Inside a `<% ... %>` block tag or variable expression.
 * - `'silverstripe-comment'` - Inside a `<%-- ... --%>` template comment.
 */
export type EmbeddedLanguageMode =
  | 'html'
  | 'css'
  | 'javascript'
  | 'silverstripe'
  | 'silverstripe-comment';

/**
 * Tracks the parser's position relative to SilverStripe delimiters only.
 * Used internally by the character-by-character state machines.
 *
 * - `'html'`               - Currently reading ordinary HTML/text content.
 * - `'silverstripe'`       - Currently inside `<% ... %>`.
 * - `'silverstripe-comment'` - Currently inside `<%-- ... --%>`.
 */
type SilverStripeState = 'html' | 'silverstripe' | 'silverstripe-comment';

/**
 * The subset of `EmbeddedLanguageMode` that corresponds to a "host" language
 * understood by a built-in VS Code language server.  Used when routing virtual
 * documents to the correct language server.
 */
type HostLanguageMode = 'html' | 'css' | 'javascript';

const EMBEDDED_TAG_PATTERN = /<\/?(script|style)\b[^>]*>/gi;

/**
 * Determine which language mode is active at a given character offset inside a
 * SilverStripe template source string.
 *
 * @param source - The full template source text.
 * @param offset - The zero-based character offset to inspect.
 * @returns The {@link EmbeddedLanguageMode} active at `offset`.
 *
 * @remarks
 * Uses a two-step approach:
 * 1. First, {@link getSilverStripeStateAtOffset} checks whether the cursor is
 *    inside a `<% %>` block or a `<%-- --%>` comment — if so, we return the
 *    SilverStripe-specific mode immediately, because `<script>`/`<style>` tags
 *    inside a SilverStripe block are not real embedded regions.
 * 2. Only if we are in plain HTML context do we call
 *    {@link getHostLanguageModeAtOffset} on the *masked* source (SS tokens
 *    replaced with spaces) to detect `<script>` / `<style>` regions.
 */
export function getLanguageModeAtOffset(
  source: string,
  offset: number
): EmbeddedLanguageMode {
  const clampedOffset = clampOffset(source, offset);
  const silverstripeState = getSilverStripeStateAtOffset(source, clampedOffset);

  if (silverstripeState !== 'html') {
    return silverstripeState;
  }

  return getHostLanguageModeAtOffset(maskSilverStripe(source), clampedOffset);
}

/**
 * Build a "virtual document" that a native VS Code language server can process.
 *
 * @param source   - The original SilverStripe template source.
 * @param language - Which embedded language region to extract (`'html'`, `'css'`,
 *   or `'javascript'`).
 * @returns A string the same length as `source` that the target language server
 *   can parse without encountering SilverStripe syntax errors.
 *
 * @remarks
 * VS Code's built-in HTML, CSS, and JS language servers only understand their own
 * syntax.  When we want completions or hovers inside an embedded region of a `.ss`
 * file, we must hand those servers a *fake* document that looks like a pure
 * HTML/CSS/JS file.
 *
 * **Masking strategy** — preserve character offsets:
 * All SilverStripe tokens (`<% %>`, `<%-- --%>`, and `$Var`) are replaced with
 * the same number of space characters by {@link maskSilverStripe}.  This keeps
 * every character at its original offset so that position-based results (hover
 * ranges, completion insert positions) translate back to the real document
 * without any adjustment.
 *
 * For `'html'`, the entire masked source is returned as-is — the HTML server
 * can handle the full file.  For `'css'` and `'javascript'`, only the content
 * *inside* the corresponding `<style>` / `<script>` tags is preserved; everything
 * outside those regions is blanked to whitespace via {@link createBlankBuffer} and
 * {@link copyRange}, again preserving offsets.
 */
export function buildVirtualDocumentContent(
  source: string,
  language: HostLanguageMode
): string {
  const maskedSource = maskSilverStripe(source);

  if (language === 'html') {
    return maskedSource;
  }

  const result = createBlankBuffer(maskedSource);
  const targetTag = language === 'css' ? 'style' : 'script';
  let regionStart: number | null = null;
  let match: RegExpExecArray | null;

  EMBEDDED_TAG_PATTERN.lastIndex = 0;
  while ((match = EMBEDDED_TAG_PATTERN.exec(maskedSource)) !== null) {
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
      copyRange(maskedSource, result, regionStart, tagStart);
      regionStart = null;
    }
  }

  if (regionStart !== null) {
    copyRange(maskedSource, result, regionStart, maskedSource.length);
  }

  return result.join('');
}

/**
 * Return the raw text from the start of the enclosing `<% ... %>` block up to
 * `offset`, or `undefined` if the cursor is not inside a SilverStripe block.
 *
 * @param source - The full template source text.
 * @param offset - The zero-based character offset of the cursor.
 * @returns The prefix string (e.g. `"<% if $Con"`) that completion providers
 *   use to decide which completions are relevant, or `undefined` when the
 *   cursor is not inside a `<% %>` block.
 *
 * @remarks
 * Used by the completion provider to determine what the user is typing inside
 * a `<% ... %>` block so the provider can suggest the right keyword snippets.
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
 * Character-by-character state machine that determines whether `offset` falls
 * inside a SilverStripe block or comment.
 *
 * @param source - The full template source text.
 * @param offset - The zero-based character offset to inspect (must already be
 *   clamped to `[0, source.length]`).
 * @returns The {@link SilverStripeState} that was active when the scan reached
 *   `offset`.
 *
 * @remarks
 * Transitions (in priority order):
 * - `html` → `silverstripe-comment` when `<%--` is encountered.
 * - `html` → `silverstripe` when `<%` is encountered (checked after `<%--`
 *   so the comment opener wins).
 * - `silverstripe-comment` → `html` when `--%>` is encountered.
 * - `silverstripe` → `html` when `%>` is encountered.
 *
 * The scanner advances by the length of each matched delimiter rather than one
 * character at a time when a delimiter is matched, so multi-character delimiters
 * are consumed atomically.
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
 * Scan for `<script>` and `<style>` tag boundaries in the already-masked source
 * to determine whether `offset` falls inside a CSS or JS embedded region.
 *
 * @param maskedSource - The template source after {@link maskSilverStripe} has
 *   replaced all SilverStripe tokens with spaces, so the regex never matches
 *   `<script>` / `<style>` text that was inside a `<% %>` block.
 * @param offset - The zero-based character offset to inspect.
 * @returns The {@link HostLanguageMode} active at `offset`.
 *
 * @remarks
 * Iterates through all `<script>` / `<style>` opening and closing tag matches in
 * document order.  If `offset` falls between an opening tag end and a closing tag
 * start, the corresponding CSS/JS mode is returned.  If `offset` is inside any
 * tag itself (between the `<` and `>`), `'html'` is returned so completions
 * come from the HTML server, not the CSS/JS server.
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

/**
 * Replace every character inside SilverStripe tokens with a space (or the
 * original whitespace character) while leaving all other characters untouched.
 *
 * @param source - The raw template source text.
 * @returns A new string of identical length where all `<% %>` / `<%-- --%>`
 *   token characters have been replaced with spaces.
 *
 * @remarks
 * The replacement preserves `\n`, `\r`, and `\t` characters (via
 * {@link blankCharacter}) so that line and column numbers remain accurate after
 * masking.  This is critical: language servers return hover ranges and completion
 * positions using line/column coordinates, which must map back to the same
 * positions in the original source.
 *
 * The multi-character delimiters `<%`, `%>`, `<%--`, and `--%>` are replaced
 * with the same number of space characters so the total length never changes.
 */
function maskSilverStripe(source: string): string {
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

/**
 * Map a single character to a blank placeholder, preserving structural whitespace.
 *
 * @param character - A single character from the source string.
 * @returns The original character if it is `\n`, `\r`, or `\t`; otherwise a
 *   space `' '`.
 *
 * @remarks
 * Preserving newlines and tabs keeps line/column positions intact after masking,
 * which is essential for mapping language-server results back to the real document.
 * A plain space is used for all other characters so the replacement is invisible
 * to parsers that only care about structure (CSS, JS, HTML).
 */
function blankCharacter(character: string): string {
  return character === '\n' || character === '\r' || character === '\t'
    ? character
    : ' ';
}

/**
 * Create an all-whitespace character array the same length as `source`.
 *
 * @param source - The masked template source whose structure dictates the buffer
 *   size and whitespace layout.
 * @returns A `string[]` where every entry is either the original whitespace
 *   character (`\n`, `\r`, `\t`) or a space — ready to have real CSS/JS content
 *   copied into it by {@link copyRange}.
 *
 * @remarks
 * Used as the base buffer for CSS and JS virtual documents: start with
 * all-whitespace (preserving newlines for accurate line numbers) and then copy
 * only the relevant embedded-language regions into it.
 */
function createBlankBuffer(source: string): string[] {
  return [...source].map(blankCharacter);
}

/**
 * Copy a slice of `source` into `buffer` at the exact same character offsets.
 *
 * @param source - The masked source string to copy characters from.
 * @param buffer - The mutable character array (created by {@link createBlankBuffer})
 *   to write into.
 * @param start  - Inclusive start index of the region to copy.
 * @param end    - Exclusive end index of the region to copy.
 *
 * @remarks
 * By writing each character at the same index it occupies in `source`, positions
 * reported by language servers for the virtual document translate directly to the
 * same positions in the original `.ss` file — no offset adjustment required.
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

function clampOffset(source: string, offset: number): number {
  return Math.max(0, Math.min(offset, source.length));
}
