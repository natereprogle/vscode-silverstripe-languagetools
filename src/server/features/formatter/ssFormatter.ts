/**
 * ssFormatter.ts
 *
 * The SilverStripe-specific formatting passes:
 *
 * 1. {@link normalizeBlockTags} puts block tags on their own lines before
 *    js-beautify runs.
 * 2. {@link realignMultilineTags} moves the later lines of a tag along with
 *    its first line, which is the only one js-beautify moves.
 * 3. {@link applySSIndentation} re-indents js-beautify's output so that open
 *    SilverStripe blocks add a level, just like open HTML elements.
 *
 * js-beautify treats `<% … %>` as opaque text, so it cannot do any of this itself.
 */

import { blockNames, blockRole, scanTags, type BlockRole, type SsTag } from '../../util/ssTags';
import { scanHtml, type HtmlToken } from './htmlTokens';

/**
 * Put each block tag on its own line, except inside attributes and raw text.
 *
 * @param {string} source - The template.
 * @returns {string} The template with those tags on lines of their own.
 */
export function normalizeBlockTags(source: string): string {
  const tags = scanTags(source);
  const names = blockNames(tags);
  // Finds the HTML tag or raw text around an offset.  A line break there could change the
  // page or split an attribute.
  const inside = rangeFinder(scanHtml(source));

  let out = '';
  let last = 0;
  for (const tag of tags) {
    // Leave `<% include %>` and the like, which may stand within a line.
    if (blockRole(tag.keyword, names) === 'none' || inside(tag.start)) {
      continue;
    }
    // New lines get the indentation of the line the tag was on.
    const lineStart = source.lastIndexOf('\n', tag.start - 1) + 1;
    const indent = /^[ \t]*/.exec(source.slice(lineStart))![0];

    out += source.slice(last, tag.start);
    // Something comes before the tag on its line, so break the line there.
    if (out.slice(out.lastIndexOf('\n') + 1).trim() !== '') {
      out = `${out.trimEnd()}\n${indent}`;
    }
    out += source.slice(tag.start, tag.end);

    last = tag.end;
    // Something comes after it, so break again and drop the space between them.
    const rest = /^[ \t]*(?=[^\s])/.exec(source.slice(tag.end));
    if (rest) {
      out += `\n${indent}`;
      last += rest[0].length;
    }
  }
  return out + source.slice(last);
}

/** A template comment or a tag, on one line or several. */
const MULTILINE_TAG_RE = /<%--[\s\S]*?--%>|<%[\s\S]*?%>/g;

/**
 * Shift the later lines of each multi-line tag by as much as js-beautify moved
 * its first line.  `before` and `after` are js-beautify's input and output.
 *
 * @param {string} before - The text js-beautify was given.
 * @param {string} after - The text it returned.
 * @returns {string} `after` with the later lines of each tag moved.
 */
export function realignMultilineTags(before: string, after: string): string {
  const originals = [...before.matchAll(MULTILINE_TAG_RE)];
  // js-beautify keeps the tags in order, so the nth here is the nth in `before`.
  let i = 0;
  return after.replace(MULTILINE_TAG_RE, (tag: string, offset: number) => {
    const original = originals[i++];
    // Only one line, or not the same tag after all, so it is safer left alone.
    if (original?.[0] !== tag || !tag.includes('\n')) {
      return tag;
    }
    // Swap the old indentation of the first line for the new one on the lines below.
    const from = lineIndent(before, original.index);
    const to = lineIndent(after, offset);
    return tag
      .split('\n')
      .map((line, n) => (n > 0 && line.startsWith(from) ? to + line.slice(from.length) : line))
      .join('\n');
  });
}

/**
 * Indentation of the line that an offset is on.
 *
 * @param {string} source - The text.
 * @param {number} offset - Any offset.
 * @returns {string} The spaces and tabs before the first other character, up to `offset`.
 */
function lineIndent(source: string, offset: number): string {
  const lineStart = offset === 0 ? 0 : source.lastIndexOf('\n', offset - 1) + 1;
  return /^[ \t]*/.exec(source.slice(lineStart, offset))![0];
}

/** A SilverStripe block that has not been closed yet. */
interface OpenBlock {
  /** Indent level of the opening tag; its closer and branches align to it. */
  level: number;
  /** Open HTML elements when the block started. */
  htmlBefore: string[];
  /** Open HTML elements at the end of each finished branch. */
  branches: string[][];
  /** Whether it has an `<% else %>`, so that one of its branches is always rendered. */
  hasElse: boolean;
}

/**
 * Re-indent `source` by its open HTML elements plus open SilverStripe blocks.
 *
 * It goes line by line, and keeps track of what is open with a list of events: the HTML
 * and block tags in document order.
 *
 * @param {string} source - The output of js-beautify.
 * @param {string} indentStr - One level of indentation.
 * @returns {string} The re-indented text.
 */
export function applySSIndentation(source: string, indentStr: string): string {
  const tags = scanTags(source);
  const names = blockNames(tags);
  const htmlTokens = scanHtml(source);
  // Three lookups: the HTML tag or comment, the raw text, and the multi-line construct
  // around an offset.
  const insideHtml = rangeFinder(htmlTokens.filter((t) => t.kind !== 'raw'));
  const rawAt = rangeFinder(htmlTokens.filter((t) => t.kind === 'raw'));
  // Multi-line constructs whose later lines move together with their first.
  const spanAt = rangeFinder(
    [
      ...htmlTokens.filter((t) => t.kind !== 'raw'),
      ...[...source.matchAll(MULTILINE_TAG_RE)].map((m) => ({
        start: m.index,
        end: m.index + m[0].length,
      })),
    ].sort((a, b) => a.start - b.start)
  );

  /**
   * A tag that opens or closes something: `html` for HTML tags, `tag` and `role` for
   * blocks.
   */
  type Event = { start: number; end: number; html?: HtmlToken; role?: BlockRole; tag?: SsTag };
  // Block tags inside an HTML tag don't affect indentation, nor do those in `<pre>` and
  // `<textarea>`, whose whitespace is content.
  const events: Event[] = [
    ...htmlTokens
      .filter((t) => t.kind === 'open' || t.kind === 'close')
      .map((html) => ({ start: html.start, end: html.end, html })),
    ...tags
      .map((tag) => ({ start: tag.start, end: tag.end, tag, role: blockRole(tag.keyword, names) }))
      .filter(({ start, role }) => {
        const raw = rawAt(start)?.name;
        return role !== 'none' && !insideHtml(start) && raw !== 'pre' && raw !== 'textarea';
      }),
  ].sort((a, b) => a.start - b.start);

  // What is open at the current position: element names, and blocks.
  let html: string[] = [];
  const blocks: OpenBlock[] = [];
  /**
   * How many levels deep a line at the current position goes.  Never shallower than the
   * enclosing block, even after a lone `</div>`.
   *
   * @returns {number} One level for each open element and block.
   */
  const level = (): number =>
    Math.max(html.length + blocks.length, (blocks[blocks.length - 1]?.level ?? -1) + 1);

  /**
   * Update what is open after passing a tag.  At each `else`, the HTML goes back to what
   * it was before the block, because only one branch is rendered.
   *
   * @param {Event} event - The tag that was passed.
   * @returns {void} Nothing; `html` and `blocks` are updated.
   */
  const apply = (event: Event): void => {
    // An element opens, then below: an element closes, a block opens, a branch ends.
    if (event.html?.kind === 'open') {
      html.push(event.html.name);
    } else if (event.html) {
      // Also drops unclosed children, e.g. `<ul><li>text</ul>`.
      const i = html.lastIndexOf(event.html.name);
      if (i !== -1) {
        html.length = i;
      }
    } else if (event.role === 'open') {
      blocks.push({ level: level(), htmlBefore: [...html], branches: [], hasElse: false });
    } else {
      const block = blocks[blocks.length - 1];
      if (!block) {
        return;
      }
      // Remember what this branch left open, and start the next one afresh.
      block.branches.push(html);
      html = [...block.htmlBefore];
      if (event.role === 'middle') {
        block.hasElse ||= event.tag!.keyword === 'else';
      } else {
        blocks.pop();
        // A block only changes the surrounding HTML when every path through it
        // does so identically, e.g. both branches open the same `<div>`.
        const [first, ...others] = block.branches;
        if (block.hasElse && others.every((b) => b.join() === first.join())) {
          html = first;
        }
      }
    }
  };

  const out: string[] = [];
  /** Old and new indentation of the last line that was placed by level. */
  let anchor = { from: '', to: '', blocks: 0 };
  // Index of the first event that has not been applied.
  let next = 0;
  let lineStart = 0;

  for (const line of source.split('\n')) {
    const lineEnd = lineStart + line.length;
    // Work out what the line starts with and what it is inside of.
    const text = line.trim();
    const indent = /^[ \t]*/.exec(line)![0];
    const contentStart = lineStart + indent.length;
    const raw = rawAt(lineStart);
    // The tag this line starts with, if any.
    const lead = events[next]?.start === contentStart ? events[next] : undefined;

    /**
     * Keep a line where it was relative to the last line placed by level.
     *
     * @param {string} extra - More indentation to add.
     * @returns {string} The line with its new indentation.
     */
    const follow = (extra = ''): string =>
      anchor.to + extra + (indent.startsWith(anchor.from) ? indent.slice(anchor.from.length) : '') + text;

    // The line break before `</pre>` is content too, so look one back as well.
    const verbatim = (raw ?? rawAt(lineStart - 1))?.name;

    // Choose how to indent the line, from the strictest case to the general one: visible
    // whitespace, blank, inside a longer tag, style, script, and all else.
    if (verbatim === 'pre' || verbatim === 'textarea') {
      out.push(line);
    } else if (text === '') {
      out.push('');
    } else if (spanAt(lineStart)) {
      out.push(follow());
    } else if (raw?.name === 'style' && !lead) {
      out.push(line.trimEnd());
    } else if (raw?.name === 'script' && !lead && rawAt(contentStart)) {
      // Code moves along with its `<script>`, plus a level for each block opened since.
      out.push(follow(indentStr.repeat(Math.max(0, blocks.length - anchor.blocks))));
    } else {
      // An ordinary line: place it by what is open around it.
      let target = level();
      // `<% else %>` and `<% end_if %>` line up with their opening tag.
      if (lead?.role === 'middle' || lead?.role === 'close') {
        target = blocks[blocks.length - 1]?.level ?? target;
      } else {
        // Closing tags at the start of a line dedent that line.
        let at = contentStart;
        while (events[next]?.html?.kind === 'close' && events[next].start === at) {
          apply(events[next]);
          at = events[next].end;
          at += /^[ \t]*/.exec(source.slice(at, lineEnd))![0].length;
          next += 1;
          target = level();
        }
      }
      const to = indentStr.repeat(target);
      // Lines inside a script stay relative to its `<script>` tag.
      if (raw?.name !== 'script' || !rawAt(contentStart)) {
        anchor = { from: indent, to, blocks: blocks.length };
      }
      out.push(to + text);
    }

    // Then apply the other tags on the line, which affect the lines below.
    while (next < events.length && events[next].start < lineEnd) {
      apply(events[next]);
      next += 1;
    }
    lineStart = lineEnd + 1;
  }

  return out.join('\n');
}

/** Part of the text, from `start` up to but not including `end`. */
interface Range {
  start: number;
  end: number;
}

/**
 * Look up the range strictly containing an offset.  `ranges` must be sorted.
 *
 * @param {readonly T[]} ranges - The ranges, which must not overlap.
 * @returns {(offset: number) => T | undefined} A function that gives the range around an
 *   offset, or undefined.
 */
function rangeFinder<T extends Range>(ranges: readonly T[]): (offset: number) => T | undefined {
  return (offset) => {
    // Binary search for the last range that starts before the offset.
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (ranges[mid].start < offset) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    // It only counts when it has not ended yet.
    const range = ranges[low - 1];
    return range && offset < range.end ? range : undefined;
  };
}
