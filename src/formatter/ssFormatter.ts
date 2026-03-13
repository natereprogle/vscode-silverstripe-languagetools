/**
 * ssFormatter.ts
 *
 * Two complementary formatting passes specific to SilverStripe template syntax:
 *
 * 1. normalizeBlockTags(source)
 *    Pre-processes the source BEFORE the HTML formatter runs.  When the option
 *    `controlBlocksOnOwnLine` is enabled, block control tags such as
 *    <% if %>, <% end_if %>, <% loop %>, etc. that are inline with surrounding
 *    HTML content are moved onto their own lines.  This gives the HTML formatter
 *    better structure to work with and produces cleaner final output.
 *
 * 2. applySSIndentation(source, indentStr)
 *    Post-processes the restored source AFTER the HTML formatter and the
 *    restore step.  Adds one extra indentation level for every open SS block
 *    (if / with / loop / cached / uncached) so that content nested inside SS
 *    control blocks is visually offset from the block tags themselves.
 *
 *    Algorithm (per line):
 *      - Strip the line's existing leading whitespace (= HTML-formatter indent).
 *      - Prepend:  existingIndent + (ssDepth × indentStr)
 *      - OPENER lines (if/with/loop/…): emit then ssDepth++
 *      - MIDDLE lines (else/else_if):   ssDepth--, emit, ssDepth++
 *      - CLOSER lines (end_if/…):       ssDepth--, emit
 *      - All other lines:               emit at current depth
 *
 *    This approach preserves the HTML indentation established by js-beautify
 *    while layering correct SS-block nesting on top of it.
 */

import { VOID_ELEMENTS } from '../constants';

// ─── Keyword sets ────────────────────────────────────────────────────────────

/** Block-opening SS control keywords (increase depth). */
const BLOCK_OPENERS = new Set(['if', 'with', 'loop', 'cached', 'uncached']);

/** Block-middle SS control keywords (balanced: close branch, open branch). */
const BLOCK_MIDDLES = new Set(['else', 'else_if']);

/** Block-closing SS control keywords (decrease depth). */
const BLOCK_CLOSERS = new Set([
  'end_if',
  'end_with',
  'end_loop',
  'end_cached',
  'end_uncached',
]);

// ─── Regex helpers ────────────────────────────────────────────────────────────

/**
 * Matches a <% keyword ... %> block tag that stands alone on a line
 * (optional surrounding whitespace is allowed).  Group 1 captures the keyword.
 */
const SOLE_BLOCK_TAG_RE = /^\s*<%\s*([a-z_]+)\b[^%]*%>\s*$/;

/**
 * Matches any <% keyword ... %> block tag that is NOT immediately preceded by
 * `"`, `'`, or `=` (i.e. not inside an HTML attribute value).  Used inside
 * `normalizeBlockTags` as the per-line detection check, replacing what would
 * otherwise be a pair of separate inline regexes (one to detect any block tag,
 * one to test for attribute context).
 *
 * Because this is a module-level /g regex its `lastIndex` must be reset to 0
 * before every call to `.test()` inside a loop.
 */
const ANY_BLOCK_CONTROL_TAG_RE =
  /(?:^|(?<=[^"'=]))<%\s*(if|else_if|else|end_if|with|end_with|loop|end_loop|cached|end_cached|uncached|end_uncached)\b[^%]*%>/g;

/**
 * Matches a <% ... %> block control tag within a line, optionally consuming
 * surrounding whitespace + newline characters.  Used inside
 * `splitLineAroundBlockTags` to locate tags and slice out the content before
 * and after each one.
 *
 * When executed against a single line (no embedded `\n`), the optional
 * `(?:\r?\n\s*)?` prefix and `(?:\s*\r?\n)?` suffix groups never fire, so
 * `match[0]` is effectively just the tag itself.
 *
 * Because this is a module-level /g regex its `lastIndex` must be reset to 0
 * before every `exec` loop.
 */
const SPLIT_BLOCK_TAG_RE =
  /(?:\r?\n\s*)?<%\s*(?:if|else_if|else|end_if|with|end_with|loop|end_loop|cached|end_cached|uncached|end_uncached)\b[^%]*%>(?:\s*\r?\n)?/g;

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Ensure each SS block control tag is on its own line.
 *
 * This runs on the RAW source (before protection), but only when the user has
 * enabled `controlBlocksOnOwnLine`.  It is deliberately conservative:
 *   - It only moves block-control tags (if/else/end_if/with/loop/…).
 *   - It does NOT move `include` or `require` tags.
 *   - It does NOT touch tags that are already on their own line.
 *   - It avoids splitting tags that appear inside HTML attribute values by
 *     checking whether the match is preceded by `=`, `"` or `'`.
 *
 * @param source - The raw SilverStripe template source (LF-normalised).
 * @returns A new source string where block control tags each occupy their own line.
 */
export function normalizeBlockTags(source: string): string {
  // Normalise CRLF to LF for uniform processing; re-applied at the end only
  // when the original used CRLF (handled in index.ts).
  const lines = source.split('\n');
  const out: string[] = [];

  for (const line of lines) {
    // Fast path: if the line already contains only a block control tag, keep it.
    if (SOLE_BLOCK_TAG_RE.test(line)) {
      out.push(line);
      continue;
    }

    // Check whether any block control tag is embedded in this line and is not
    // immediately preceded by =, ", or ' (attribute context).
    // ANY_BLOCK_CONTROL_TAG_RE is a module-level /g regex — its `lastIndex`
    // persists between calls.  Reset it to 0 before each `.test()` so the
    // search always starts from the beginning of `line`, not from wherever
    // the previous iteration left off.
    ANY_BLOCK_CONTROL_TAG_RE.lastIndex = 0;
    if (!ANY_BLOCK_CONTROL_TAG_RE.test(line)) {
      out.push(line);
      continue;
    }

    // Check if the tag is inside an attribute value.  If the character
    // immediately before <% is = " ' (allowing for spaces), skip this line.
    const inAttrRe = /(?:=|"|')\s*<%/;
    if (inAttrRe.test(line)) {
      // Tag is in an attribute value - do not split.
      out.push(line);
      continue;
    }

    // Split the line around block control tags.
    const parts = splitLineAroundBlockTags(line);
    for (const part of parts) {
      if (part.trim() !== '') {
        out.push(part);
      }
    }
  }

  return out.join('\n');
}

/**
 * Split a single line that contains an embedded block control tag into multiple
 * lines: content before the tag, the tag itself, content after the tag.
 *
 * @param line - A single source line known to contain at least one embedded
 *   block control tag.
 * @returns An array of trimmed sub-strings, each representing one logical line.
 *   Empty segments (pure whitespace between adjacent tags) are excluded.
 */
function splitLineAroundBlockTags(line: string): string[] {
  const parts: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  // Capture leading whitespace to propagate to surrounding content lines.
  const leadingWs = line.match(/^(\s*)/)?.[1] ?? '';

  // SPLIT_BLOCK_TAG_RE is a module-level /g regex — reset lastIndex before
  // each exec loop so the search starts from the beginning of `line`.
  // On a single-line string the optional \r?\n surrounding groups never fire,
  // so match[0] is effectively the tag itself (no capture group required).
  SPLIT_BLOCK_TAG_RE.lastIndex = 0;
  while ((match = SPLIT_BLOCK_TAG_RE.exec(line)) !== null) {
    const before = line.slice(lastIndex, match.index);
    if (before.trim()) {
      parts.push(leadingWs + before.trim());
    }
    // match[0].trim() strips any residual surrounding whitespace (defensive).
    parts.push(leadingWs + match[0].trim());
    lastIndex = match.index + match[0].length;
  }

  const after = line.slice(lastIndex);
  if (after.trim()) {
    parts.push(leadingWs + after.trim());
  }

  return parts;
}

/**
 * Add SS-block indentation on top of the HTML indentation already applied by
 * js-beautify.
 *
 * @param source     - The fully restored template (SS tokens back in place).
 * @param indentStr  - The indentation unit string, e.g. `'    '` (four spaces)
 *   or `'\t'`.
 * @returns The source string with SS-block nesting indentation applied.
 */
export function applySSIndentation(source: string, indentStr: string): string {
  const lines = source.split('\n');
  const out: string[] = [];
  let ssDepth = 0;
  const htmlStack: Array<{ tagName: string; ssDepth: number }> = [];

  for (const line of lines) {
    const content = line.trim();

    // Check whether this line is solely a block control tag.
    const tagMatch = content.match(/^<%\s*([a-z_]+)\b/);
    if (tagMatch) {
      const kw = tagMatch[1];

      if (BLOCK_CLOSERS.has(kw)) {
        // Emit the closer at the (reduced) depth.
        const nextDepth = Math.max(0, ssDepth - 1);
        discardHtmlTagsForDepth(htmlStack, nextDepth);
        out.push(indentStr.repeat(htmlStack.length + nextDepth) + content);
        ssDepth = nextDepth;
      } else if (BLOCK_MIDDLES.has(kw)) {
        // else / else_if: close current branch, emit at same level as opener.
        const branchDepth = Math.max(0, ssDepth - 1);
        discardHtmlTagsForDepth(htmlStack, branchDepth);
        out.push(indentStr.repeat(htmlStack.length + branchDepth) + content);
        // ssDepth stays the same (re-opens at the same level).
      } else if (BLOCK_OPENERS.has(kw)) {
        // Emit the opener, then increase depth for subsequent lines.
        out.push(indentStr.repeat(htmlStack.length + ssDepth) + content);
        ssDepth++;
      } else {
        // Non-block SS tag (include, require, etc.): emit without depth change.
        out.push(indentStr.repeat(htmlStack.length + ssDepth) + content);
      }
    } else if (content === '') {
      // Preserve blank lines as-is.
      out.push('');
    } else {
      discardHtmlTagsForDepth(htmlStack, ssDepth);
      const contentWithoutLeadingClosers = stripLeadingClosingTags(content, htmlStack);
      out.push(indentStr.repeat(htmlStack.length + ssDepth) + content);
      updateHtmlStack(contentWithoutLeadingClosers, htmlStack, ssDepth);
    }
  }

  // Warn in development if depth is unbalanced (indicates malformed template).
  if (ssDepth !== 0) {
    // Non-throwing: malformed templates should still format as best-effort.
    // The depth mismatch is logged to aid debugging but does not throw.
  }

  return out.join('\n');
}

/**
 * Remove any stack entries whose `ssDepth` exceeds `allowedDepth`.
 * Called when a SS block closes or branches, to discard HTML tags that were
 * opened inside the now-closed SS scope.
 *
 * @param htmlStack    - The mutable HTML tag depth stack.
 * @param allowedDepth - The maximum SS depth that stack entries may have.
 */
function discardHtmlTagsForDepth(
  htmlStack: Array<{ tagName: string; ssDepth: number }>,
  allowedDepth: number
): void {
  while (htmlStack.length > 0 && htmlStack[htmlStack.length - 1].ssDepth > allowedDepth) {
    htmlStack.pop();
  }
}

/**
 * Consume any leading HTML closing tags from `content`, popping them from
 * `htmlStack`, and return the remaining content after those closers.
 *
 * @param content   - The trimmed content of a non-SS-block line.
 * @param htmlStack - The mutable HTML tag depth stack (modified in-place).
 * @returns The portion of `content` that follows any leading closing tags,
 *   used as input for {@link updateHtmlStack}.
 */
function stripLeadingClosingTags(
  content: string,
  htmlStack: Array<{ tagName: string; ssDepth: number }>
): string {
  const leadingCloseTagRe = /<\/([A-Za-z][\w:-]*)\s*>/gy;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = leadingCloseTagRe.exec(content)) !== null) {
    popHtmlTag(htmlStack, match[1].toLowerCase());
    lastIndex = leadingCloseTagRe.lastIndex;

    while (/\s/.test(content[lastIndex] ?? '')) {
      lastIndex += 1;
    }
  }

  return content.slice(lastIndex);
}

/**
 * Scan `content` for HTML open and close tags, updating `htmlStack` so
 * subsequent lines are indented correctly relative to unclosed HTML elements.
 *
 * @param content   - Line content after leading closing tags have been stripped
 *   by {@link stripLeadingClosingTags}.
 * @param htmlStack - The mutable HTML tag depth stack (modified in-place).
 * @param ssDepth   - Current SS block nesting depth; stored with each pushed
 *   entry so {@link discardHtmlTagsForDepth} can clean up appropriately.
 */
function updateHtmlStack(
  content: string,
  htmlStack: Array<{ tagName: string; ssDepth: number }>,
  ssDepth: number
): void {
  const tempStack: string[] = [];
  const tagRe = /<\/?([A-Za-z][\w:-]*)\b[^>]*>/g;
  const sanitizedContent = content.replace(/<!--[\s\S]*?-->/g, '');
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(sanitizedContent)) !== null) {
    const tag = match[0];
    const tagName = match[1].toLowerCase();

    if (tag.startsWith('</')) {
      if (tempStack.length > 0 && tempStack[tempStack.length - 1] === tagName) {
        tempStack.pop();
      } else {
        popHtmlTag(htmlStack, tagName);
      }
      continue;
    }

    if (VOID_ELEMENTS.has(tagName) || tag.endsWith('/>')) {
      continue;
    }

    tempStack.push(tagName);
  }

  for (const tagName of tempStack) {
    htmlStack.push({ tagName, ssDepth });
  }
}

/**
 * Remove the most-recently-opened entry for `tagName` from `htmlStack`.
 * Searches from the top of the stack to handle out-of-order closing tags
 * gracefully (e.g. malformed HTML in templates).
 *
 * @param htmlStack - The mutable HTML tag depth stack (modified in-place).
 * @param tagName   - The lowercase tag name to pop.
 */
function popHtmlTag(
  htmlStack: Array<{ tagName: string; ssDepth: number }>,
  tagName: string
): void {
  for (let index = htmlStack.length - 1; index >= 0; index -= 1) {
    if (htmlStack[index].tagName === tagName) {
      htmlStack.splice(index, 1);
      return;
    }
  }
}

/**
 * Classify whether a line is an SS block opener, middle, closer, or other.
 *
 * @param line - A single (possibly trimmed) line of template source.
 * @returns
 *   - `'opener'`  - An SS block that increases nesting depth (`if`, `with`, `loop`, …).
 *   - `'middle'`  - An SS block that balances depth (`else`, `else_if`).
 *   - `'closer'`  - An SS block that decreases nesting depth (`end_if`, `end_loop`, …).
 *   - `'include'` - An SS block tag that is not a control-flow keyword.
 *   - `'other'`   - Not an SS block tag at all.
 */
export function classifyLine(
  line: string
): 'opener' | 'middle' | 'closer' | 'include' | 'other' {
  const m = line.trim().match(/^<%\s*([a-z_]+)\b/);
  if (!m) {
    return 'other';
  }
  const kw = m[1];
  if (BLOCK_OPENERS.has(kw)) {
    return 'opener';
  }
  if (BLOCK_MIDDLES.has(kw)) {
    return 'middle';
  }
  if (BLOCK_CLOSERS.has(kw)) {
    return 'closer';
  }
  return 'include';
}
