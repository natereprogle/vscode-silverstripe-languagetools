/**
 * codeTokens.ts
 *
 * Just enough of a JavaScript and CSS scanner to tell strings, regexes and
 * comments from the code around them.
 */

export interface Range {
  start: number;
  end: number;
}

/** Keywords and punctuation after which `/` starts a regex, not a division. */
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do))\s*$/;

/** Strings, regexes and comments in JavaScript, or strings and comments in CSS. */
export function scanCode(text: string, { start, end }: Range, isScript: boolean): Record<'literals' | 'comments', Range[]> {
  const literals: Range[] = [];
  const comments: Range[] = [];
  let i = start;
  while (i < end) {
    const c = text[i];
    let close = -1;
    if (text.startsWith('/*', i) || (isScript && text.startsWith('//', i))) {
      close = text[i + 1] === '*' ? text.indexOf('*/', i + 2) + 2 : text.indexOf('\n', i);
      close = close < i + 2 || close > end ? end : close;
      comments.push({ start: i, end: close });
    } else if (c === '"' || c === "'" || (isScript && c === '`')) {
      close = literalEnd(text, i, end, c);
      literals.push({ start: i, end: close });
    } else if (isScript && c === '/' && BEFORE_REGEX.test(text.slice(Math.max(start, i - 40), i))) {
      close = literalEnd(text, i, end, c);
      if (text[close - 1] === '/' && close > i + 1) {
        literals.push({ start: i, end: close });
      } else {
        close = -1;
      }
    }
    i = close === -1 ? i + 1 : close;
  }
  return { literals, comments };
}

/**
 * Offset past the closing `quote`, or of the line break if there is none.  The
 * source may hold escapes as written for JavaScript (`\'`) or already doubled
 * for SilverStripe (`\\'`), and both must be skipped.
 */
function literalEnd(text: string, open: number, end: number, quote: string): number {
  let inClass = false;
  let i = open + 1;
  while (i < end) {
    const c = text[i];
    if (c === '\\') {
      const run = /^\\{1,4}/.exec(text.slice(i, i + 4))![0].length;
      i += run === 4 ? 4 : Math.min(run, 2) + 1;
      continue;
    }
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

export function findRange(ranges: readonly Range[], offset: number): Range | undefined {
  return ranges.find((r) => offset >= r.start && offset < r.end);
}
