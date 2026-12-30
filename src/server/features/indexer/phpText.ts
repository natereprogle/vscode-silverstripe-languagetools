/**
 * phpText.ts
 *
 * Reading PHP as text: blanking what isn't code, and finding where brackets and
 * arguments end.  Shared by the parser and the expression reader.
 */

/**
 * Everything in PHP that is not code.  The alternatives are, in order: a heredoc or
 * nowdoc (group 1 is its quote, group 2 its closing word), a block comment, a `//`
 * comment, a `#` comment, and strings in single and double quotes.
 *
 * `#[` starts an attribute rather than a comment, so it is left out.
 */
const OPAQUE_RE =
  /<<<[ \t]*(['"]?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#(?!\[)[^\n]*|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/g;

/**
 * Blank what could be mistaken for code.  Every offset stays the same, so a match in
 * either result can be looked up in the original.
 *
 * @param {string} content - The PHP source.
 * @returns {{ code: string; text: string }} The source twice: `code` for finding
 *   structure and `text` for reading strings.
 */
export function mask(content: string): { code: string; text: string } {
  /**
   * Replace everything except line breaks with spaces.
   *
   * @param {string} s - The text to blank.
   * @returns {string} Text of the same length.
   */
  const blank = (s: string): string => s.replace(/[^\n]/g, ' ');
  return {
    /** Comments and strings blanked: safe to match structure against. */
    code: content.replace(OPAQUE_RE, blank),
    /** Only comments blanked: safe to read string values from. */
    // A comment starts with `/` or `#`; the other matches are strings and stay.
    text: content.replace(OPAQUE_RE, (s) => (/^(?:\/|#)/.test(s) ? blank(s) : s)),
  };
}

/**
 * Every match of a pattern that starts in part of a text.
 *
 * @param {RegExp} re - The pattern, which must be global so that each search continues
 *   after the last.
 * @param {string} text - The text to search.
 * @param {number} start - Offset to search from.
 * @param {number} end - Matches starting here or later are left out.
 * @returns {Generator<RegExpExecArray>} The matches, one at a time.
 */
export function* within(re: RegExp, text: string, start: number, end: number): Generator<RegExpExecArray> {
  // A copy, because `lastIndex` is state: a shared pattern may be in use elsewhere.
  const scanner = new RegExp(re);
  scanner.lastIndex = start;
  let m: RegExpExecArray | null;
  while ((m = scanner.exec(text)) !== null && m.index < end) {
    yield m;
  }
}

/**
 * Find where a bracket closes.  Brackets of all three kinds are counted together, which
 * is enough for code that is valid.
 *
 * @param {string} code - Source with comments and strings blanked, so theirs are not
 *   counted.
 * @param {number} open - Offset of the opening bracket.
 * @returns {number} Offset of the bracket closing the one at `open`, or the end of the
 *   text if there is none.
 */
export function matchBracket(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      // Back to where it started, so this is the partner of the first bracket.
      if (depth === 0) {
        return i;
      }
    }
  }
  return code.length;
}

/**
 * Split at the commas that are not inside brackets, as in `$a, foo($b, $c)`.
 *
 * @param {string} code - Source with comments and strings blanked.
 * @param {number} start - Offset just after the opening bracket.
 * @param {number} end - Offset of the closing bracket.
 * @returns {[number, number][]} `[start, end]` of each non-empty comma-separated part.
 */
export function splitTopLevel(code: string, start: number, end: number): [number, number][] {
  const parts: [number, number][] = [];
  let from = start;
  for (let i = start; i <= end; i += 1) {
    // The end of the text finishes the last part, just as a comma would.
    if (i === end || code[i] === ',') {
      // Strings are blanked in `code`, so test for width rather than content.
      if (i > from) {
        parts.push([from, i]);
      }
      from = i + 1;
    } else if ('([{'.includes(code[i])) {
      // Jump over nested brackets, commas and all.
      i = matchBracket(code, i);
    }
  }
  return parts;
}
