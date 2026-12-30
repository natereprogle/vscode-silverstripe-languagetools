/**
 * ssTags.ts
 *
 * The single scanner for `<% … %>` tags and the single implementation of
 * block matching.  Diagnostics, auto-close, the formatter, and scope analysis
 * all build on this module, so they can never disagree about what is a block.
 *
 * It mirrors SilverStripe's own parser (`SSTemplateParser.peg`):
 *
 *  - Only `<%-- … --%>` hides tags.  SilverStripe has no notion of HTML
 *    comments, `<script>`, or `<style>`, so tags inside those are live.
 *  - Blocks pair purely by nesting order.  Indentation is irrelevant.
 *  - `cached`, `uncached` and `cacheblock` may be closed by any of
 *    `end_cached`, `end_uncached` and `end_cacheblock`.
 *  - Projects can register their own blocks, so an unknown `<% foo %>` is a
 *    block when the template also contains `<% end_foo %>`.
 */

/** One `<% … %>` tag. The offsets are those in the template. */
export interface SsTag {
  /** First word of the tag: `if`, `end_if`, `include`, … (`''` if none). */
  keyword: string;
  /** Text between the keyword and `%>`. */
  args: string;
  argsStart: number;
  start: number;
  /** Offset just past `%>`. */
  end: number;
}

/**
 * `middle` is `else` and `else_if`.  `none` is a tag that is not part of a block, such as
 * `include`.
 *
 * What a tag does for a block.
 */
export type BlockRole = 'open' | 'middle' | 'close' | 'none';

/**
 * A comment (which may be unclosed), or a tag with its keyword and arguments.
 *
 * Groups, for a tag only: the space before the keyword, the keyword, and the arguments.
 */
const TAG_RE = /<%--[\s\S]*?(?:--%>|$)|<%(\s*)([A-Za-z_]\w*)?([\s\S]*?)%>/g;

/** Blocks SilverStripe has itself. */
const BUILT_IN_BLOCKS = new Set(['if', 'loop', 'with', 'control', 'cached', 'uncached', 'cacheblock']);
/** Blocks that can be closed by each other's closing tag. */
const CACHE_BLOCKS = new Set(['cached', 'uncached', 'cacheblock']);

/**
 * Every complete tag in document order.  Template comments are skipped.
 *
 * @param {string} source - The template.
 * @returns {SsTag[]} The tags.  One without `%>` is left out.
 */
export function scanTags(source: string): SsTag[] {
  const tags: SsTag[] = [];
  for (const m of source.matchAll(TAG_RE)) {
    // Comments are matched only to skip the tags inside them.
    if (m[0].startsWith('<%--')) {
      continue;
    }
    const keyword = m[2] ?? '';
    tags.push({
      keyword,
      args: m[3],
      argsStart: m.index + 2 + m[1].length + keyword.length,
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return tags;
}

/**
 * Block names in play for these tags: the built-ins plus custom blocks.
 *
 * @param {readonly SsTag[]} tags - All tags of the template.
 * @returns {Set<string>} The names, without `end_`.
 */
export function blockNames(tags: readonly SsTag[]): Set<string> {
  const names = new Set(BUILT_IN_BLOCKS);
  for (const { keyword } of tags) {
    // `<% end_foo %>` shows that `<% foo %>` is a block, and not just a tag.
    if (keyword.startsWith('end_')) {
      names.add(keyword.slice(4));
    }
  }
  return names;
}

/**
 * What a tag does, going by its keyword.
 *
 * @param {string} keyword - The first word of the tag.
 * @param {ReadonlySet<string>} names - The names of blocks, from {@link blockNames}.
 * @returns {BlockRole} Its role.
 */
export function blockRole(keyword: string, names: ReadonlySet<string>): BlockRole {
  if (keyword === 'else' || keyword === 'else_if') {
    return 'middle';
  }
  if (keyword.startsWith('end_')) {
    return 'close';
  }
  return names.has(keyword) ? 'open' : 'none';
}

/**
 * `unclosed` are openers without a closer, and `orphans` closers without an opener.
 *
 * How the block tags of a template belong together.
 */
export interface BlockMatches {
  pairs: { open: SsTag; close: SsTag }[];
  unclosed: SsTag[];
  orphans: SsTag[];
}

/**
 * Pairs the tags with a stack.  A closer takes the nearest opener it can close, and
 * anything opened in between was never closed.
 *
 * @param {string} source - The template, for the indentation of its tags.
 * @param {SsTag[]} tags - Its tags, if they were scanned already.
 * @returns {BlockMatches} The pairs, and the tags that are not part of one.
 */
export function matchBlocks(source: string, tags = scanTags(source)): BlockMatches {
  const names = blockNames(tags);
  const pairs: BlockMatches['pairs'] = [];
  const unclosed: SsTag[] = [];
  const orphans: SsTag[] = [];
  // Blocks that are open at this point, innermost last.
  const stack: SsTag[] = [];

  for (const tag of tags) {
    const role = blockRole(tag.keyword, names);
    if (role === 'open') {
      stack.push(tag);
    } else if (role === 'close') {
      const name = tag.keyword.slice(4);
      let i = stack.length - 1;
      // Look outwards for a block this can close.
      while (i >= 0 && !closes(name, stack[i].keyword)) {
        i -= 1;
      }
      if (i < 0) {
        orphans.push(tag);
        continue;
      }
      // Anything opened after the match was left open.
      unclosed.push(...stack.splice(i + 1));
      pairs.push({ open: stack.pop()!, close: tag });
    }
  }
  // Whatever is open at the end has no closer.
  unclosed.push(...stack);

  return {
    pairs,
    // Report the most likely culprit of each, in the order of the template.
    unclosed: unclosed
      .map((open) => blameByIndentation(source, open, pairs))
      .sort((a, b) => a.start - b.start),
    orphans,
  };
}

/**
 * Whether `end_<name>` can close a block opened by `opener`.
 *
 * @param {string} name - The name in the closing tag, without `end_`.
 * @param {string} opener - The keyword of the opening tag.
 * @returns {boolean} True for the same name, and among the cache blocks.
 */
function closes(name: string, opener: string): boolean {
  return name === opener || (CACHE_BLOCKS.has(name) && CACHE_BLOCKS.has(opener));
}

/**
 * Pick the most helpful tag to report for a block that really is unclosed.
 *
 * When an inner `end_if` is missing, nesting order hands the outer `end_if` to
 * the inner `if`, leaving the outer one unclosed.  If the closer lines up with
 * the outer opener instead, the inner tag is the one missing its closer.
 *
 * This only moves an existing error; it can never create one, so odd
 * indentation in a balanced template is always fine.
 *
 * @param {string} source - The template.
 * @param {SsTag} open - The tag that nesting order leaves unclosed.
 * @param {BlockMatches['pairs']} pairs - The pairs found so far, corrected when another
 *   tag is blamed.
 * @returns {SsTag} The tag to report.
 */
function blameByIndentation(source: string, open: SsTag, pairs: BlockMatches['pairs']): SsTag {
  let blamed = open;
  for (;;) {
    const column = lineIndent(source, blamed.start);
    // A deeper block of the same kind that got the closer standing in this tag's column.
    const stolen =
      column !== null &&
      pairs.find(({ open: inner, close }) => {
        const innerColumn = lineIndent(source, inner.start);
        return (
          inner.start > blamed.start &&
          closes(close.keyword.slice(4), blamed.keyword) &&
          innerColumn !== null &&
          innerColumn > column &&
          lineIndent(source, close.start) === column
        );
      });
    // No such block, so this is the one.
    if (!stolen) {
      return blamed;
    }
    // Give the closer to this tag. The inner one is unclosed now, and may in turn have
    // lost its closer to one further in, so look again.
    const inner = stolen.open;
    stolen.open = blamed;
    blamed = inner;
  }
}

/**
 * Column of `offset` when it is the first non-blank on its line, else null.
 *
 * @param {string} source - The template.
 * @param {number} offset - Offset of a tag.
 * @returns {number | null} The column, or null when something else comes before it on the
 *   line.
 */
function lineIndent(source: string, offset: number): number | null {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  return source.slice(lineStart, offset).trim() === '' ? offset - lineStart : null;
}
