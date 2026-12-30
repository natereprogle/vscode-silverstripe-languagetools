/**
 * backslashRule.ts  —  SS_W003
 *
 * SilverStripe unescapes template text: `\d` is sent to the browser as `d`, and
 * only `\\d` arrives as `\d`.  That breaks regular expressions, escaped quotes
 * and CSS escapes, so this warns about single backslashes in `<script>`,
 * `<style>` and HTML attributes.
 *
 * A backslash at the very end of a line is worse.  The parser cannot match it,
 * and drops the rest of the template or fails, so it is reported anywhere.
 *
 * See `Text` and `Text__finalise` in SilverStripe's `SSTemplateParser.peg`.
 */

import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { findRange, scanCode, type Range } from '../../../util/codeTokens';
import { maskSilverStripe } from '../../../util/embeddedRegions';
import { lineAtOffset } from '../../../util/offset';
import { scanHtml } from '../../formatter/htmlTokens';
import { replaceLookups } from '../../template/lookup';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';

/** Diagnostic code of this rule. */
export const CODE_BACKSLASH = 'SS_W003';

/** Backslashes to report together: those in one string, or one on its own. */
export interface BackslashIssue {
  /** Each backslash to double. */
  offsets: number[];
  line: number;
  start: number;
  end: number;
  /** The first escape, e.g. `\d`. */
  escape: string;
  /** Whether it is the last character of its line, which breaks the template. */
  endsLine: boolean;
}

/** `\$Foo`, `\{$Foo}` and `\<%` are how a template prints those literally. */
const INTENDED_RE = /\\(?:\$[A-Za-z_]|\{\$[A-Za-z_]|<%)/y;

/**
 * Backslashes in one string, regex or attribute are reported together.
 *
 * @param {string} source - Text of the template.
 * @param {IgnoreMap} ignoreMap - Lines on which nothing should be reported.
 * @returns {BackslashIssue[]} The issues, in document order.
 */
export function detectBackslashes(
  source: string,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): BackslashIssue[] {
  if (!source.includes('\\')) {
    return [];
  }
  // SilverStripe parses the arguments in `$Foo.Bar("\d")` itself.
  const masked = replaceLookups(maskSilverStripe(source), ' ');
  // Offsets by the string or place they belong to.
  const groups = new Map<string, number[]>();
  /**
   * Adds a backslash to its group.
   *
   * @param {string} key - Identifies the group.
   * @param {number} offset - Offset of the backslash.
   * @returns {void} Nothing; `groups` is updated.
   */
  const add = (key: string, offset: number): void => {
    groups.set(key, [...(groups.get(key) ?? []), offset]);
  };

  // 1. Backslashes in scripts, styles and tags.  Those in plain text are left alone.
  for (const token of scanHtml(source)) {
    let literals: Range[];
    let comments: Range[] = [];
    // Find the strings, for grouping, and the comments, where it makes no difference.
    if (token.kind === 'raw' && (token.name === 'script' || token.name === 'style')) {
      ({ literals, comments } = scanCode(masked, token, token.name === 'script'));
    } else if (token.kind === 'open' || token.kind === 'void') {
      // In a tag, the strings are its quoted attribute values.
      literals = [...masked.slice(token.start, token.end).matchAll(/"[^"]*"|'[^']*'/g)].map((m) => ({
        start: token.start + m.index,
        end: token.start + m.index + m[0].length,
      }));
    } else {
      continue;
    }
    for (const offset of singleBackslashes(source, masked, token)) {
      // One at the end of a line is left for step 2.
      if (masked[offset + 1] !== '\n' && !findRange(comments, offset)) {
        // Group by string and line, or by itself when it is not in a string.
        add(`${findRange(literals, offset)?.start ?? offset}:${lineAtOffset(source, offset)}`, offset);
      }
    }
  }
  // 2. Backslashes that end a line, which do harm anywhere in the template.
  for (const offset of singleBackslashes(source, masked, { start: 0, end: masked.length })) {
    if (masked[offset + 1] === '\n') {
      add(`end:${offset}`, offset);
    }
  }

  // 3. Turn each group into an issue that runs from its first backslash to its last.
  return [...groups.values()]
    .map((offsets) => ({
      offsets,
      line: lineAtOffset(source, offsets[0]),
      start: offsets[0],
      // Include the escaped character, but not a line break.
      end: offsets[offsets.length - 1] + (source[offsets[0] + 1] === '\n' ? 1 : 2),
      escape: source.slice(offsets[0], offsets[0] + 2).trimEnd(),
      endsLine: source[offsets[0] + 1] === '\n',
    }))
    .filter((issue) => !isIgnored(issue.line, ignoreMap))
    .sort((a, b) => a.start - b.start);
}

export const backslashRule: DiagnosticRule = {
  code: CODE_BACKSLASH,
  setting: 'backslashes',
  defaultLevel: 'warning',
  /**
   * Reports the backslashes that SilverStripe would remove or fail on.
   *
   * @param {RuleCollectContext} context - The document and where to put the results.
   * @returns {void} Nothing; problems are pushed to `out`.
   */
  collect({ source, document, ignoreMap, out }) {
    for (const { start, end, escape, endsLine } of detectBackslashes(source, ignoreMap)) {
      out.push({
        range: { start: document.positionAt(start), end: document.positionAt(end) },
        message: endsLine
          ? 'SilverStripe cannot read a backslash at the end of a line. Did you mean "\\\\"?\n\n' +
            'Everything after it is lost, or the template fails to render. Double the backslash to keep it.'
          : `SilverStripe removes single backslashes when it renders a template. Did you mean "\\${escape}"?\n\n` +
            'The browser receives it without the backslash, which can break JavaScript and CSS, ' +
            'especially regular expressions and escaped quotes. Double the backslash to keep it.',
        code: CODE_BACKSLASH,
        source: DIAGNOSTIC_SOURCE,
      });
    }
  },
};

/**
 * Finds backslashes that are neither doubled nor there to print template syntax.
 *
 * @param {string} source - Text of the template.
 * @param {string} masked - The same text with SilverStripe syntax blanked.
 * @param {Range} range - Where to look.
 * @returns {Generator<number>} The offset of each one, in order.
 */
function* singleBackslashes(source: string, masked: string, { start, end }: Range): Generator<number> {
  for (let i = start; i < end; i += 1) {
    if (masked[i] !== '\\') {
      continue;
    }
    // The regex is sticky, so this tests for `\$Foo` and the like exactly here.  It reads
    // `source` because `$Foo` and `<%` are blank in `masked`.
    INTENDED_RE.lastIndex = i;
    if (masked[i + 1] !== '\\' && i + 1 < masked.length && !INTENDED_RE.test(source)) {
      yield i;
    }
    i += 1; // Skip the escaped character, which may itself be a backslash.
  }
}
