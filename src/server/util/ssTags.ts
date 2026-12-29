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

export type BlockRole = 'open' | 'middle' | 'close' | 'none';

const TAG_RE = /<%--[\s\S]*?(?:--%>|$)|<%(\s*)([A-Za-z_]\w*)?([\s\S]*?)%>/g;

const BUILT_IN_BLOCKS = new Set(['if', 'loop', 'with', 'control', 'cached', 'uncached', 'cacheblock']);
const CACHE_BLOCKS = new Set(['cached', 'uncached', 'cacheblock']);

/** Every complete tag in document order.  Template comments are skipped. */
export function scanTags(source: string): SsTag[] {
  const tags: SsTag[] = [];
  for (const m of source.matchAll(TAG_RE)) {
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

/** Block names in play for these tags: the built-ins plus custom blocks. */
export function blockNames(tags: readonly SsTag[]): Set<string> {
  const names = new Set(BUILT_IN_BLOCKS);
  for (const { keyword } of tags) {
    if (keyword.startsWith('end_')) {
      names.add(keyword.slice(4));
    }
  }
  return names;
}

export function blockRole(keyword: string, names: ReadonlySet<string>): BlockRole {
  if (keyword === 'else' || keyword === 'else_if') {
    return 'middle';
  }
  if (keyword.startsWith('end_')) {
    return 'close';
  }
  return names.has(keyword) ? 'open' : 'none';
}

export interface BlockMatches {
  pairs: { open: SsTag; close: SsTag }[];
  unclosed: SsTag[];
  orphans: SsTag[];
}

export function matchBlocks(source: string, tags = scanTags(source)): BlockMatches {
  const names = blockNames(tags);
  const pairs: BlockMatches['pairs'] = [];
  const unclosed: SsTag[] = [];
  const orphans: SsTag[] = [];
  const stack: SsTag[] = [];

  for (const tag of tags) {
    const role = blockRole(tag.keyword, names);
    if (role === 'open') {
      stack.push(tag);
    } else if (role === 'close') {
      const name = tag.keyword.slice(4);
      let i = stack.length - 1;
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
  unclosed.push(...stack);

  return {
    pairs,
    unclosed: unclosed
      .map((open) => blameByIndentation(source, open, pairs))
      .sort((a, b) => a.start - b.start),
    orphans,
  };
}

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
 */
function blameByIndentation(source: string, open: SsTag, pairs: BlockMatches['pairs']): SsTag {
  let blamed = open;
  for (;;) {
    const column = lineIndent(source, blamed.start);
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
    if (!stolen) {
      return blamed;
    }
    const inner = stolen.open;
    stolen.open = blamed;
    blamed = inner;
  }
}

/** Column of `offset` when it is the first non-blank on its line, else null. */
function lineIndent(source: string, offset: number): number | null {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  return source.slice(lineStart, offset).trim() === '' ? offset - lineStart : null;
}
