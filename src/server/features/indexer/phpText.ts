/**
 * phpText.ts
 *
 * Reading PHP as text: blanking what isn't code, and finding where brackets and
 * arguments end.  Shared by the parser and the expression reader.
 */

const OPAQUE_RE =
  /<<<[ \t]*(['"]?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#(?!\[)[^\n]*|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/g;

export function mask(content: string): { code: string; text: string } {
  const blank = (s: string): string => s.replace(/[^\n]/g, ' ');
  return {
    /** Comments and strings blanked: safe to match structure against. */
    code: content.replace(OPAQUE_RE, blank),
    /** Only comments blanked: safe to read string values from. */
    text: content.replace(OPAQUE_RE, (s) => (/^(?:\/|#)/.test(s) ? blank(s) : s)),
  };
}

export function* within(re: RegExp, text: string, start: number, end: number): Generator<RegExpExecArray> {
  const scanner = new RegExp(re);
  scanner.lastIndex = start;
  let m: RegExpExecArray | null;
  while ((m = scanner.exec(text)) !== null && m.index < end) {
    yield m;
  }
}

/** Offset of the bracket closing the one at `open` (end of text if none). */
export function matchBracket(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return code.length;
}

/** `[start, end]` of each non-empty comma-separated part. */
export function splitTopLevel(code: string, start: number, end: number): [number, number][] {
  const parts: [number, number][] = [];
  let from = start;
  for (let i = start; i <= end; i += 1) {
    if (i === end || code[i] === ',') {
      // Strings are blanked in `code`, so test for width rather than content.
      if (i > from) {
        parts.push([from, i]);
      }
      from = i + 1;
    } else if ('([{'.includes(code[i])) {
      i = matchBracket(code, i);
    }
  }
  return parts;
}
