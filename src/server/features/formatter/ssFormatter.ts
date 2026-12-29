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

/** Put each block tag on its own line, except inside attributes and raw text. */
export function normalizeBlockTags(source: string): string {
  const tags = scanTags(source);
  const names = blockNames(tags);
  const inside = rangeFinder(scanHtml(source));

  let out = '';
  let last = 0;
  for (const tag of tags) {
    if (blockRole(tag.keyword, names) === 'none' || inside(tag.start)) {
      continue;
    }
    const lineStart = source.lastIndexOf('\n', tag.start - 1) + 1;
    const indent = /^[ \t]*/.exec(source.slice(lineStart))![0];

    out += source.slice(last, tag.start);
    if (out.slice(out.lastIndexOf('\n') + 1).trim() !== '') {
      out = `${out.trimEnd()}\n${indent}`;
    }
    out += source.slice(tag.start, tag.end);

    last = tag.end;
    const rest = /^[ \t]*(?=[^\s])/.exec(source.slice(tag.end));
    if (rest) {
      out += `\n${indent}`;
      last += rest[0].length;
    }
  }
  return out + source.slice(last);
}

const MULTILINE_TAG_RE = /<%--[\s\S]*?--%>|<%[\s\S]*?%>/g;

/**
 * Shift the later lines of each multi-line tag by as much as js-beautify moved
 * its first line.  `before` and `after` are js-beautify's input and output.
 */
export function realignMultilineTags(before: string, after: string): string {
  const originals = [...before.matchAll(MULTILINE_TAG_RE)];
  let i = 0;
  return after.replace(MULTILINE_TAG_RE, (tag: string, offset: number) => {
    const original = originals[i++];
    if (original?.[0] !== tag || !tag.includes('\n')) {
      return tag;
    }
    const from = lineIndent(before, original.index);
    const to = lineIndent(after, offset);
    return tag
      .split('\n')
      .map((line, n) => (n > 0 && line.startsWith(from) ? to + line.slice(from.length) : line))
      .join('\n');
  });
}

function lineIndent(source: string, offset: number): string {
  const lineStart = offset === 0 ? 0 : source.lastIndexOf('\n', offset - 1) + 1;
  return /^[ \t]*/.exec(source.slice(lineStart, offset))![0];
}

interface OpenBlock {
  /** Indent level of the opening tag; its closer and branches align to it. */
  level: number;
  /** Open HTML elements when the block started. */
  htmlBefore: string[];
  /** Open HTML elements at the end of each finished branch. */
  branches: string[][];
  hasElse: boolean;
}

/** Re-indent `source` by its open HTML elements plus open SilverStripe blocks. */
export function applySSIndentation(source: string, indentStr: string): string {
  const tags = scanTags(source);
  const names = blockNames(tags);
  const htmlTokens = scanHtml(source);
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

  type Event = { start: number; end: number; html?: HtmlToken; role?: BlockRole; tag?: SsTag };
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

  let html: string[] = [];
  const blocks: OpenBlock[] = [];
  // Never shallower than the enclosing block, even after a lone `</div>`.
  const level = (): number =>
    Math.max(html.length + blocks.length, (blocks[blocks.length - 1]?.level ?? -1) + 1);

  const apply = (event: Event): void => {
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
  let next = 0;
  let lineStart = 0;

  for (const line of source.split('\n')) {
    const lineEnd = lineStart + line.length;
    const text = line.trim();
    const indent = /^[ \t]*/.exec(line)![0];
    const contentStart = lineStart + indent.length;
    const raw = rawAt(lineStart);
    const lead = events[next]?.start === contentStart ? events[next] : undefined;

    const follow = (extra = ''): string =>
      anchor.to + extra + (indent.startsWith(anchor.from) ? indent.slice(anchor.from.length) : '') + text;

    // The line break before `</pre>` is content too, so look one back as well.
    const verbatim = (raw ?? rawAt(lineStart - 1))?.name;

    if (verbatim === 'pre' || verbatim === 'textarea') {
      out.push(line);
    } else if (text === '') {
      out.push('');
    } else if (spanAt(lineStart)) {
      out.push(follow());
    } else if (raw?.name === 'style' && !lead) {
      out.push(line.trimEnd());
    } else if (raw?.name === 'script' && !lead && rawAt(contentStart)) {
      out.push(follow(indentStr.repeat(Math.max(0, blocks.length - anchor.blocks))));
    } else {
      let target = level();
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

    while (next < events.length && events[next].start < lineEnd) {
      apply(events[next]);
      next += 1;
    }
    lineStart = lineEnd + 1;
  }

  return out.join('\n');
}

interface Range {
  start: number;
  end: number;
}

/** Look up the range strictly containing an offset.  `ranges` must be sorted. */
function rangeFinder<T extends Range>(ranges: readonly T[]): (offset: number) => T | undefined {
  return (offset) => {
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
    const range = ranges[low - 1];
    return range && offset < range.end ? range : undefined;
  };
}
