/**
 * ssFormatter.ts
 *
 * Two complementary formatting passes specific to SilverStripe template
 * syntax:
 *
 * 1. {@link normalizeBlockTags} — pre-process the raw source so SS control
 *    block tags sit on their own lines before js-beautify runs.  This
 *    gives the HTML formatter cleaner structure to work with.
 *
 * 2. {@link applySSIndentation} — post-process the restored source by
 *    layering an additional indent level for every open SS block (`if`,
 *    `loop`, `with`, `cached`, `uncached`) on top of the HTML
 *    indentation that js-beautify already established.
 *
 * BUG-B FIX — embedded JS/CSS indentation preservation
 * ----------------------------------------------------
 * The original implementation called `.trim()` on every line and then
 * re-indented purely from the stack depths, which silently wiped out the
 * per-line indentation that js-beautify had applied inside `<script>` and
 * `<style>` blocks.  The result was that every line of JavaScript or CSS
 * ended up at the same column.
 *
 * The new pass tracks when the walker is inside a `<script>` or `<style>`
 * tag and, while inside, preserves the original leading whitespace from
 * js-beautify.  It still adds an `ssDepth * indentStr` offset so wrapping
 * the script in an outer `<% if %>` continues to nest correctly.
 */

import { VOID_ELEMENTS } from '../../../shared/constants';

// ─── Keyword sets ────────────────────────────────────────────────────────────

const BLOCK_OPENERS = new Set(['if', 'with', 'loop', 'cached', 'uncached']);
const BLOCK_MIDDLES = new Set(['else', 'else_if']);
const BLOCK_CLOSERS = new Set([
  'end_if',
  'end_with',
  'end_loop',
  'end_cached',
  'end_uncached',
]);

/** Embedded-language tags that hold "opaque" content js-beautify will format. */
const EMBEDDED_HOST_TAGS = new Set(['script', 'style']);

// ─── Regex helpers ───────────────────────────────────────────────────────────

const SOLE_BLOCK_TAG_RE = /^\s*<%\s*([a-z_]+)\b[^%]*%>\s*$/;

const ANY_BLOCK_CONTROL_TAG_RE =
  /(?:^|(?<=[^"'=]))<%\s*(if|else_if|else|end_if|with|end_with|loop|end_loop|cached|end_cached|uncached|end_uncached)\b[^%]*%>/g;

const SPLIT_BLOCK_TAG_RE =
  /(?:\r?\n\s*)?<%\s*(?:if|else_if|else|end_if|with|end_with|loop|end_loop|cached|end_cached|uncached|end_uncached)\b[^%]*%>(?:\s*\r?\n)?/g;

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Ensure each SS block control tag is on its own line.
 *
 * Only block-control tags (if/else/end_if/with/loop/…) are split.  Tags
 * already alone on a line are left untouched.  Tags inside HTML attribute
 * values are detected (by checking for a preceding `=`, `"`, or `'`) and
 * left in place.
 */
export function normalizeBlockTags(source: string): string {
  const lines = source.split('\n');
  const out: string[] = [];

  for (const line of lines) {
    if (SOLE_BLOCK_TAG_RE.test(line)) {
      out.push(line);
      continue;
    }

    ANY_BLOCK_CONTROL_TAG_RE.lastIndex = 0;
    if (!ANY_BLOCK_CONTROL_TAG_RE.test(line)) {
      out.push(line);
      continue;
    }

    const inAttrRe = /(?:=|"|')\s*<%/;
    if (inAttrRe.test(line)) {
      out.push(line);
      continue;
    }

    const parts = splitLineAroundBlockTags(line);
    for (const part of parts) {
      if (part.trim() !== '') {
        out.push(part);
      }
    }
  }

  return out.join('\n');
}

function splitLineAroundBlockTags(line: string): string[] {
  const parts: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const leadingWs = line.match(/^(\s*)/)?.[1] ?? '';

  SPLIT_BLOCK_TAG_RE.lastIndex = 0;
  while ((match = SPLIT_BLOCK_TAG_RE.exec(line)) !== null) {
    const before = line.slice(lastIndex, match.index);
    if (before.trim()) {
      parts.push(leadingWs + before.trim());
    }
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
 * Apply SS block indentation on top of js-beautify's HTML indentation.
 *
 * The walker keeps two stacks:
 *  - `ssDepth` — number of open `<% if/loop/with/cached/uncached %>` blocks.
 *  - `htmlStack` — open HTML elements (annotated with the SS depth at which
 *    they were opened).
 *
 * For each line:
 *  - Block tags: emit at the appropriate depth, then mutate `ssDepth`.
 *  - Lines inside `<script>`: keep the original leading whitespace
 *    produced by js-beautify and prepend an `ssDepth × indentStr` offset
 *    (BUG B fix — js-beautify re-indented JS relative to position 0, so
 *    we add the SS-block offset to nest it under the surrounding `<% %>`).
 *  - Lines inside `<style>`: emit **verbatim** (the user's leading
 *    whitespace, no transform, no offset).  `<style>` content is opaque
 *    to js-beautify (`content_unformatted: ['style']` in
 *    `htmlFormatter.ts`), so the user-authored indent is the final
 *    indent.  Adding an offset would double-count.
 *  - Plain HTML / text lines: trim and re-indent to `(htmlStack.length +
 *    ssDepth) × indentStr`.
 */
export function applySSIndentation(source: string, indentStr: string): string {
  const lines = source.split('\n');
  const out: string[] = [];
  let ssDepth = 0;
  const htmlStack: Array<{ tagName: string; ssDepth: number }> = [];

  for (const line of lines) {
    const trimmed = line.trim();

    // Detect an SS block control tag on its own line first — these always
    // affect depth regardless of being inside a script/style block.
    const tagMatch = trimmed.match(/^<%\s*([a-z_]+)\b/);
    if (tagMatch) {
      const kw = tagMatch[1];
      if (BLOCK_CLOSERS.has(kw)) {
        const nextDepth = Math.max(0, ssDepth - 1);
        discardHtmlTagsForDepth(htmlStack, nextDepth);
        out.push(indentStr.repeat(htmlStack.length + nextDepth) + trimmed);
        ssDepth = nextDepth;
        continue;
      }
      if (BLOCK_MIDDLES.has(kw)) {
        const branchDepth = Math.max(0, ssDepth - 1);
        discardHtmlTagsForDepth(htmlStack, branchDepth);
        out.push(indentStr.repeat(htmlStack.length + branchDepth) + trimmed);
        continue;
      }
      if (BLOCK_OPENERS.has(kw)) {
        out.push(indentStr.repeat(htmlStack.length + ssDepth) + trimmed);
        ssDepth += 1;
        continue;
      }
      // Non-block SS tag (include, require, etc.): emit without depth change.
      out.push(indentStr.repeat(htmlStack.length + ssDepth) + trimmed);
      continue;
    }

    if (trimmed === '') {
      out.push('');
      continue;
    }

    // BUG B FIX (script + style)
    // ──────────────────────────
    // When inside an embedded host (`<script>` or `<style>`), the line's
    // original whitespace is meaningful and must NOT be trimmed.  How we
    // build the output line depends on whether js-beautify reformatted
    // the host's contents:
    //
    //   • `<script>` — js-beautify ran its JS sub-formatter, so leading
    //     whitespace reflects nesting relative to position 0.  Preserve
    //     it and prepend `ssDepth × indentStr` so the script content
    //     nests correctly under any surrounding `<% if %>` block.
    //
    //   • `<style>` — js-beautify treats `<style>` as
    //     `content_unformatted` (see `htmlFormatter.ts`), so the user's
    //     whitespace IS the final whitespace.  Emit verbatim.  Adding
    //     `ssDepth × indentStr` would double-count.
    const embeddedHost = currentEmbeddedHost(htmlStack);
    if (embeddedHost !== null) {
      const closesEmbeddedHost = closesEmbeddedHostAtLineStart(trimmed);
      if (closesEmbeddedHost) {
        // The closing </script>/</style>: this and any following text on the
        // line return to "outside" indentation. Treat it like a normal HTML
        // line: strip leading closers from the stack and emit at the
        // resulting depth.
        discardHtmlTagsForDepth(htmlStack, ssDepth);
        const contentWithoutLeadingClosers = stripLeadingClosingTags(trimmed, htmlStack);
        out.push(indentStr.repeat(htmlStack.length + ssDepth) + trimmed);
        updateHtmlStack(contentWithoutLeadingClosers, htmlStack, ssDepth);
        continue;
      }
      if (embeddedHost === 'style') {
        // Verbatim — preserve the user's whitespace exactly.
        out.push(line.replace(/\s+$/, ''));
        continue;
      }
      // script: keep the original leading whitespace + SS offset.
      const originalLeadingWs = line.match(/^([ \t]*)/)?.[0] ?? '';
      const restOfLine = line.slice(originalLeadingWs.length);
      out.push(indentStr.repeat(ssDepth) + originalLeadingWs + restOfLine.trimEnd());
      // The line might itself contain a nested <script>/<style> close — but
      // js-beautify never produces that, and tracking it would require
      // re-tokenising.  Skip the html-stack update while inside embedded
      // content; the eventual closing tag is handled above.
      continue;
    }

    // Plain HTML / text line: original behaviour.
    discardHtmlTagsForDepth(htmlStack, ssDepth);
    const contentWithoutLeadingClosers = stripLeadingClosingTags(trimmed, htmlStack);
    out.push(indentStr.repeat(htmlStack.length + ssDepth) + trimmed);
    updateHtmlStack(contentWithoutLeadingClosers, htmlStack, ssDepth);
  }

  return out.join('\n');
}

// ─── Embedded-host detection ────────────────────────────────────────────────

/**
 * Walks `htmlStack` top-down and returns the innermost embedded host tag
 * (`'script'` or `'style'`) or `null` if the cursor is not inside one.
 * Used to decide whether js-beautify will have re-indented this line
 * (`'script'`) or whether it is opaque user-authored content (`'style'`).
 */
function currentEmbeddedHost(
  htmlStack: ReadonlyArray<{ tagName: string }>
): 'script' | 'style' | null {
  for (let i = htmlStack.length - 1; i >= 0; i -= 1) {
    const t = htmlStack[i].tagName;
    if (t === 'script' || t === 'style') {
      return t;
    }
  }
  return null;
}

function closesEmbeddedHostAtLineStart(trimmed: string): boolean {
  const m = /^<\/([A-Za-z][\w:-]*)/.exec(trimmed);
  if (!m) {
    return false;
  }
  return EMBEDDED_HOST_TAGS.has(m[1].toLowerCase());
}

// ─── HTML-stack maintenance ─────────────────────────────────────────────────

function discardHtmlTagsForDepth(
  htmlStack: Array<{ tagName: string; ssDepth: number }>,
  allowedDepth: number
): void {
  while (
    htmlStack.length > 0 &&
    htmlStack[htmlStack.length - 1].ssDepth > allowedDepth
  ) {
    htmlStack.pop();
  }
}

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
 * Classify whether a line is an SS block opener, middle, closer, include, or
 * other.  Exposed for tests and external consumers — the indenter inlines its
 * own classification for speed.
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
