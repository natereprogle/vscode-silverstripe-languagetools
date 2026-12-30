/**
 * codeTokens.ts
 *
 * Just enough of a JavaScript and CSS scanner to tell strings, regexes and
 * comments from the code around them.
 */

/** Part of a text, from `start` up to but not including `end`. */
export interface Range {
  start: number;
  end: number;
}

/**
 * Keywords and punctuation after which `/` starts a regex, not a division.
 *
 * Matched against the code just before the `/`. The start of the text counts too.
 */
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do))\s*$/;

/**
 * Strings, regexes and comments in JavaScript, or strings and comments in CSS.
 *
 * @param {string} text - The text, with SilverStripe masked where it could contain
 *   quotes.
 * @param {Range} range - The part to scan.
 * @param {boolean} isScript - Whether it is JavaScript. CSS has no `//`, template
 *   literals or regexes.
 * @returns {Record<'literals' | 'comments', Range[]>} Both lists, each in the order of
 *   the text.
 */
export function scanCode(text: string, { start, end }: Range, isScript: boolean): Record<'literals' | 'comments', Range[]> {
  const literals: Range[] = [];
  const comments: Range[] = [];
  let i = start;
  while (i < end) {
    const c = text[i];
    // Where the token that starts here ends, or -1 when it is plain code.
    let close = -1;
    // A comment.
    if (text.startsWith('/*', i) || (isScript && text.startsWith('//', i))) {
      close = text[i + 1] === '*' ? text.indexOf('*/', i + 2) + 2 : text.indexOf('\n', i);
      // Not closed, or closed outside the range: it runs to the end.
      close = close < i + 2 || close > end ? end : close;
      comments.push({ start: i, end: close });
    } else if (c === '"' || c === "'" || (isScript && c === '`')) {
      // A string, or a template literal.
      close = literalEnd(text, i, end, c);
      literals.push({ start: i, end: close });
    } else if (isScript && c === '/' && BEFORE_REGEX.test(text.slice(Math.max(start, i - 40), i))) {
      // Perhaps a regex. 40 characters are enough to see what comes before it.
      close = literalEnd(text, i, end, c);
      // Only when it is closed on the same line. Otherwise it was a division after all.
      if (text[close - 1] === '/' && close > i + 1) {
        literals.push({ start: i, end: close });
      } else {
        close = -1;
      }
    }
    // Continue after the token, so that nothing inside it is looked at.
    i = close === -1 ? i + 1 : close;
  }
  return { literals, comments };
}

/**
 * Offset past the closing `quote`, or of the line break if there is none.  The
 * source may hold escapes as written for JavaScript (`\'`) or already doubled
 * for SilverStripe (`\\'`), and both must be skipped.
 *
 * @param {string} text - The text.
 * @param {number} open - Offset of the opening quote, or of the `/` of a regex.
 * @param {number} end - Where to stop looking.
 * @param {string} quote - The character that closes it.
 * @returns {number} The offset, or `end` when neither was found.
 */
function literalEnd(text: string, open: number, end: number, quote: string): number {
  // Within `[…]` in a regex, a `/` does not close it.
  let inClass = false;
  let i = open + 1;
  while (i < end) {
    const c = text[i];
    if (c === '\\') {
      // Up to four backslashes. Four are two escaped ones, doubled. With fewer, the first
      // one or two escape the character that follows.
      const run = /^\\{1,4}/.exec(text.slice(i, i + 4))![0].length;
      i += run === 4 ? 4 : Math.min(run, 2) + 1;
      continue;
    }
    // Only template literals may go on over several lines.
    if (c === '\n' && quote !== '`') {
      return i;
    }
    if (quote === '/' && (c === '[' || c === ']')) {
      inClass = c === '[';
    } else if (c === quote && !inClass) {
      return i + 1;
    }
    i += 1;
  }
  return end;
}

/**
 * The range that contains an offset.
 *
 * @param {readonly Range[]} ranges - The ranges to look in.
 * @param {number} offset - The offset to look for.
 * @returns {Range | undefined} The first that contains it, or undefined.
 */
export function findRange(ranges: readonly Range[], offset: number): Range | undefined {
  return ranges.find((r) => offset >= r.start && offset < r.end);
}
