/**
 * lookup.ts
 *
 * Parses the variable expressions SilverStripe calls lookups, such as
 * `$Image.Fill(300, "a (b)").URL`, including nested parentheses and quotes.
 */

import { getLanguageModeAtOffset } from '../../util/embeddedRegions';
import { matchBlocks, scanTags, type SsTag } from '../../util/ssTags';
import { bareNames } from './bareNames';
import { GLOBAL_VARIABLES, LOOP_VARIABLES, SCOPE_VARIABLES } from './builtins';

const QUOTED_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

export interface Segment {
  name: string;
  start: number;
  end: number;
}

export interface Lookup {
  segments: Segment[];
  start: number;
  end: number;
}

/** Parse a lookup whose first name starts at `offset` (after any `$`). */
export function parseLookup(source: string, offset: number): Lookup {
  const segments: Segment[] = [];
  let at = offset;
  for (;;) {
    const start = at;
    while (at < source.length && /\w/.test(source[at])) {
      at += 1;
    }
    segments.push({ name: source.slice(start, at), start, end: at });
    if (at > start && source[at] === '(') {
      at = skipArguments(source, at);
    }
    // A dot only continues the lookup when a name follows, or when the lookup
    // is still being typed; `Hello $Name.` just ends a sentence.
    if (at === start || source[at] !== '.') {
      return { segments, start: offset, end: at };
    }
    at += 1;
  }
}

/** Every `$Foo.Bar(1)` or `{$Foo}` in `text`, braces included. */
export function findLookups(text: string): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  let last = 0;
  for (const m of text.matchAll(/(?<!\\)\$(?=[A-Za-z_])/g)) {
    if (m.index < last) {
      continue; // Inside the arguments of the previous one.
    }
    const { end } = parseLookup(text, m.index + 1);
    const braced = text[m.index - 1] === '{' && text[m.index - 2] !== '\\' && text[end] === '}';
    last = braced ? end + 1 : end;
    found.push({ start: braced ? m.index - 1 : m.index, end: last });
  }
  return found;
}

export interface PlacedLookup extends Lookup {
  /** The `<% %>` tag it is in, or null when it prints a value. */
  tag: SsTag | null;
  /** Written without its `$`, as in `<% if Foo %>`. */
  isBare: boolean;
}

/**
 * Every variable SilverStripe evaluates, in order, including those used as
 * arguments and those in a tag without their `$`.  Comments and quoted strings are skipped.
 */
export function allLookups(source: string, tags = scanTags(source)): PlacedLookup[] {
  const blank = (s: string): string => ' '.repeat(s.length);
  const masked = source
    .replace(/<%--[\s\S]*?(?:--%>|$)/g, blank)
    .replace(/<%[\s\S]*?%>/g, (tag) => tag.replace(QUOTED_RE, blank));
  const found: PlacedLookup[] = [];
  const strings: { start: number; end: number }[] = [];
  let next = 0;
  for (const m of masked.matchAll(/(?<!\\)\$(?=[A-Za-z_])/g)) {
    if (strings.some((s) => m.index > s.start && m.index < s.end)) {
      continue;
    }
    const lookup = parseLookup(source, m.index + 1);
    for (const s of source.slice(lookup.start, lookup.end).matchAll(QUOTED_RE)) {
      strings.push({ start: lookup.start + s.index, end: lookup.start + s.index + s[0].length });
    }
    while (next < tags.length && tags[next].end <= m.index) {
      next += 1;
    }
    found.push({ ...lookup, tag: tags[next]?.start < m.index ? tags[next] : null, isBare: false });
  }
  for (const tag of tags) {
    for (const { offset } of bareNames(tag)) {
      found.push({ ...parseLookup(source, offset), tag, isBare: true });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Fill lookups with `fill`, keeping every offset. */
export function replaceLookups(text: string, fill: string, bracedOnly = false): string {
  let out = '';
  let last = 0;
  for (const { start, end } of findLookups(text)) {
    if (!bracedOnly || text[start] === '{') {
      out += text.slice(last, start) + fill.repeat(end - start);
      last = end;
    }
  }
  return out + text.slice(last);
}

/** The lookup under the cursor: `$Foo.Bar`, or a bare name as in `<% if Foo %>`. */
export function lookupAt(source: string, offset: number): Lookup | null {
  for (const m of source.matchAll(/(?<!\\)\$(?=[A-Za-z_]|$|[^\w$])/g)) {
    if (m.index >= offset) {
      break;
    }
    const lookup = parseLookup(source, m.index + 1);
    if (offset <= lookup.end && lookup.segments.some((s) => offset >= s.start && offset <= s.end)) {
      return getLanguageModeAtOffset(source, offset) === 'silverstripe-comment' ? null : lookup;
    }
  }
  const tag = scanTags(source).find((t) => offset > t.start && offset < t.end);
  for (const { offset: start } of tag ? bareNames(tag) : []) {
    const lookup = parseLookup(source, start);
    if (offset >= lookup.start && offset <= lookup.end) {
      return lookup;
    }
  }
  return null;
}

export interface CallSite {
  /** Offset of the method name. */
  nameOffset: number;
  /** Zero-based index of the argument under the cursor. */
  argument: number;
}

/** The innermost `Method(` whose arguments contain the cursor. */
export function callAt(source: string, offset: number): CallSite | null {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  const open: CallSite[] = [];
  let quote = '';
  // Quotes only count inside parentheses: outside they may be HTML attributes.
  for (let i = lineStart; i < offset; i += 1) {
    const c = source[i];
    if (quote) {
      if (c === '\\') {
        i += 1;
      } else if (c === quote) {
        quote = '';
      }
    } else if (c === '(') {
      const name = /[A-Za-z_]\w*$/.exec(source.slice(lineStart, i));
      const isCall = name && (open.length > 0 || lookupAt(source, lineStart + name.index));
      if (isCall) {
        open.push({ nameOffset: lineStart + name.index, argument: 0 });
      }
    } else if (open.length > 0) {
      if (c === '"' || c === "'") {
        quote = c;
      } else if (c === ')') {
        open.pop();
      } else if (c === ',') {
        open[open.length - 1].argument += 1;
      }
    }
  }
  return open.pop() ?? null;
}

/** Names a template reads from its own top-level scope, in order of use. */
export function variablesUsed(source: string): string[] {
  const builtin = new Set(
    [...GLOBAL_VARIABLES, ...LOOP_VARIABLES, ...SCOPE_VARIABLES].map((v) => v.name)
  );
  const inner = matchBlocks(source).pairs.filter((p) => /^(?:loop|with)$/.test(p.open.keyword));
  const visible = source.replace(/<%--[\s\S]*?--%>/g, (c) => ' '.repeat(c.length));
  const names = new Set<string>();
  for (const m of visible.matchAll(/(?<!\\)\$([A-Za-z_]\w*)/g)) {
    const isInner = inner.some((p) => m.index >= p.open.end && m.index < p.close.start);
    if (!isInner && !builtin.has(m[1])) {
      names.add(m[1]);
    }
  }
  return [...names];
}

/** Offset just past the `)` matching the `(` at `open`; stays on one line. */
function skipArguments(source: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let i = open; i < source.length && source[i] !== '\n'; i += 1) {
    const c = source[i];
    if (quote) {
      if (c === '\\') {
        i += 1;
      } else if (c === quote) {
        quote = '';
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '(') {
      depth += 1;
    } else if (c === ')') {
      depth -= 1;
      if (depth === 0) {
        return i + 1;
      }
    }
  }
  return open;
}
