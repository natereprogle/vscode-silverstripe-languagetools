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

/** A double- or single-quoted string, with escaped quotes inside it. */
const QUOTED_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

/** One name in a lookup, such as `Fill` in `$Image.Fill(300).URL`. */
export interface Segment {
  /** Empty while the name is still being typed, as in `$` or `$Image.`. */
  name: string;
  start: number;
  end: number;
}

/** A whole lookup, split at its dots. */
export interface Lookup {
  /** Never empty. */
  segments: Segment[];
  /** Start of the first name, after any `$`. */
  start: number;
  /** End of the last name or of its arguments. */
  end: number;
}

/**
 * Parse a lookup whose first name starts at `offset` (after any `$`).
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - Where the first name starts.
 * @returns {Lookup} The lookup.  Its only segment is empty when there is no name at
 *   `offset`.
 */
export function parseLookup(source: string, offset: number): Lookup {
  const segments: Segment[] = [];
  let at = offset;
  for (;;) {
    // Read one name.
    const start = at;
    while (at < source.length && /\w/.test(source[at])) {
      at += 1;
    }
    segments.push({ name: source.slice(start, at), start, end: at });
    // Step over the arguments of a call, as in `Fill(300, 200)`.
    if (at > start && source[at] === '(') {
      at = skipArguments(source, at);
    }
    // A dot only continues the lookup when a name follows, or when the lookup
    // is still being typed; `Hello $Name.` just ends a sentence.
    if (at === start || source[at] !== '.') {
      return { segments, start: offset, end: at };
    }
    // Step over the dot and read the next name.
    at += 1;
  }
}

/**
 * Every `$Foo.Bar(1)` or `{$Foo}` in `text`, braces included.
 *
 * @param {string} text - Text to search.
 * @returns {{ start: number; end: number }[]} The range of each lookup, in order.
 *   Lookups used as arguments are part of the one around them.
 */
export function findLookups(text: string): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  let last = 0;
  // A `$` before a name.  `\$` is an escaped dollar sign.
  for (const m of text.matchAll(/(?<!\\)\$(?=[A-Za-z_])/g)) {
    if (m.index < last) {
      continue; // Inside the arguments of the previous one.
    }
    const { end } = parseLookup(text, m.index + 1);
    // Include the braces of `{$Foo}`, but only when both are there and the first is not
    // escaped.
    const braced = text[m.index - 1] === '{' && text[m.index - 2] !== '\\' && text[end] === '}';
    last = braced ? end + 1 : end;
    found.push({ start: braced ? m.index - 1 : m.index, end: last });
  }
  return found;
}

/** A lookup together with how the template uses it. */
export interface PlacedLookup extends Lookup {
  /** The `<% %>` tag it is in, or null when it prints a value. */
  tag: SsTag | null;
  /** Written without its `$`, as in `<% if Foo %>`. */
  isBare: boolean;
}

/**
 * Every variable SilverStripe evaluates, in order, including those used as
 * arguments and those in a tag without their `$`.  Comments and quoted strings are skipped.
 *
 * @param {string} source - Text of the template.
 * @param {SsTag[]} tags - Its tags, if they have been scanned already.
 * @returns {PlacedLookup[]} The lookups, sorted by where they start.
 */
export function allLookups(source: string, tags = scanTags(source)): PlacedLookup[] {
  /**
   * Replace text with spaces, so that later offsets stay the same.
   *
   * @param {string} s - Text to blank.
   * @returns {string} As many spaces as there were characters.
   */
  const blank = (s: string): string => ' '.repeat(s.length);
  // Hide what SilverStripe does not evaluate: comments, and strings inside tags.
  const masked = source
    .replace(/<%--[\s\S]*?(?:--%>|$)/g, blank)
    .replace(/<%[\s\S]*?%>/g, (tag) => tag.replace(QUOTED_RE, blank));
  // `strings` collects the quoted arguments of the lookups found so far.  A `$` inside
  // `$Title("costs $Price")` is only text.
  const found: PlacedLookup[] = [];
  const strings: { start: number; end: number }[] = [];
  // Position in `tags`, which moves forward along with the lookups.
  let next = 0;
  // First pass: names written with a `$`.
  for (const m of masked.matchAll(/(?<!\\)\$(?=[A-Za-z_])/g)) {
    if (strings.some((s) => m.index > s.start && m.index < s.end)) {
      continue;
    }
    const lookup = parseLookup(source, m.index + 1);
    for (const s of source.slice(lookup.start, lookup.end).matchAll(QUOTED_RE)) {
      strings.push({ start: lookup.start + s.index, end: lookup.start + s.index + s[0].length });
    }
    // Skip tags that end before this lookup.  The next one contains it, if it has started
    // already.
    while (next < tags.length && tags[next].end <= m.index) {
      next += 1;
    }
    found.push({ ...lookup, tag: tags[next]?.start < m.index ? tags[next] : null, isBare: false });
  }
  // Second pass: names in tags without a `$`, as in `<% if Foo %>`.
  for (const tag of tags) {
    for (const { offset } of bareNames(tag)) {
      found.push({ ...parseLookup(source, offset), tag, isBare: true });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/**
 * Fill lookups with `fill`, keeping every offset.
 *
 * @param {string} text - Text to change.
 * @param {string} fill - One character to put in place of each character of a lookup.
 * @param {boolean} bracedOnly - Only replace those written as `{$Foo}`.
 * @returns {string} The text, at its original length.
 */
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

/**
 * The lookup under the cursor: `$Foo.Bar`, or a bare name as in `<% if Foo %>`.
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - Offset of the cursor.
 * @returns {Lookup | null} The lookup, or null when there is none or it is in a comment.
 */
export function lookupAt(source: string, offset: number): Lookup | null {
  // A `$` before a name, or before nothing yet, as when it has just been typed.
  for (const m of source.matchAll(/(?<!\\)\$(?=[A-Za-z_]|$|[^\w$])/g)) {
    // Everything from here on starts after the cursor.
    if (m.index >= offset) {
      break;
    }
    const lookup = parseLookup(source, m.index + 1);
    // The cursor has to be on a name.  Among the arguments of a call it belongs to
    // another lookup, which a later round finds.
    if (offset <= lookup.end && lookup.segments.some((s) => offset >= s.start && offset <= s.end)) {
      return getLanguageModeAtOffset(source, offset) === 'silverstripe-comment' ? null : lookup;
    }
  }
  // Not on a `$` name, so try the ones without a `$` in the tag around the cursor.
  const tag = scanTags(source).find((t) => offset > t.start && offset < t.end);
  for (const { offset: start } of tag ? bareNames(tag) : []) {
    const lookup = parseLookup(source, start);
    if (offset >= lookup.start && offset <= lookup.end) {
      return lookup;
    }
  }
  return null;
}

/** A method call that is being typed. */
export interface CallSite {
  /** Offset of the method name. */
  nameOffset: number;
  /** Zero-based index of the argument under the cursor. */
  argument: number;
}

/**
 * The innermost `Method(` whose arguments contain the cursor.
 *
 * Only the current line is read.
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - Offset of the cursor.
 * @returns {CallSite | null} The call, or null when the cursor is not among any
 *   arguments.
 */
export function callAt(source: string, offset: number): CallSite | null {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  // Calls whose `)` has not been reached, innermost last.
  const open: CallSite[] = [];
  let quote = '';
  // Quotes only count inside parentheses: outside they may be HTML attributes.
  for (let i = lineStart; i < offset; i += 1) {
    const c = source[i];
    // Inside a string: only its closing quote matters, and `\` escapes the next
    // character.
    if (quote) {
      if (c === '\\') {
        i += 1;
      } else if (c === quote) {
        quote = '';
      }
    } else if (c === '(') {
      // A name right before the `(` makes it a call.  Outside any call it must be part of
      // a lookup, so that `(` in ordinary text is ignored.
      const name = /[A-Za-z_]\w*$/.exec(source.slice(lineStart, i));
      const isCall = name && (open.length > 0 || lookupAt(source, lineStart + name.index));
      if (isCall) {
        open.push({ nameOffset: lineStart + name.index, argument: 0 });
      }
    } else if (open.length > 0) {
      // A comma moves on to the next argument of the innermost call.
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

/**
 * Names a template reads from its own top-level scope, in order of use.
 *
 * @param {string} source - Text of the template.
 * @returns {string[]} The names without `$`, each once.  Built-in variables are left out.
 */
export function variablesUsed(source: string): string[] {
  const builtin = new Set(
    [...GLOBAL_VARIABLES, ...LOOP_VARIABLES, ...SCOPE_VARIABLES].map((v) => v.name)
  );
  // Inside a `loop` or `with`, names belong to another object.
  const inner = matchBlocks(source).pairs.filter((p) => /^(?:loop|with)$/.test(p.open.keyword));
  // Blank comments, keeping offsets.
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

/**
 * Offset just past the `)` matching the `(` at `open`; stays on one line.
 *
 * @param {string} source - Text of the template.
 * @param {number} open - Offset of the `(`.
 * @returns {number} The offset after the `)`, or `open` itself when the line has no
 *   matching one.
 */
function skipArguments(source: string, open: number): number {
  // `depth` counts open parentheses, and `quote` is the one that ends the current string.
  let depth = 0;
  let quote = '';
  for (let i = open; i < source.length && source[i] !== '\n'; i += 1) {
    const c = source[i];
    // Parentheses inside a string do not count.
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
