/**
 * unclosedBlockRule.ts  —  SS_E001
 *
 * Reports block tags that are never closed and `<% end_* %>` tags that close
 * nothing.  All matching is done by `matchBlocks` in `util/ssTags.ts`; this
 * file only turns its result into diagnostics.
 */


import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { lineAtOffset } from '../../../util/offset';
import { matchBlocks } from '../../../util/ssTags';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';

/** Diagnostic code of this rule. */
export const CODE_UNCLOSED_BLOCK = 'SS_E001';

/** A block tag without its counterpart. */
export interface BlockIssue {
  /** Block name without the `end_` prefix (e.g. `'if'`). */
  keyword: string;
  /** 0-based line of the offending tag. */
  line: number;
  /** `true` for a closer with no opener, `false` for an opener with no closer. */
  isOrphan: boolean;
  start: number;
  end: number;
}

/**
 * Finds openers without a closer and closers without an opener.
 *
 * @param {string} source - Text of the template.
 * @param {IgnoreMap} ignoreMap - Lines on which nothing should be reported.
 * @returns {BlockIssue[]} The issues, in document order.
 */
export function detectUnclosedBlocks(
  source: string,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): BlockIssue[] {
  const { unclosed, orphans } = matchBlocks(source);
  // Put both kinds in one list, then describe, filter and sort them alike.
  return [
    ...unclosed.map((tag) => ({ tag, isOrphan: false })),
    ...orphans.map((tag) => ({ tag, isOrphan: true })),
  ]
    .map(({ tag, isOrphan }) => ({
      // `end_if` is reported as `if`.
      keyword: isOrphan ? tag.keyword.slice(4) : tag.keyword,
      line: lineAtOffset(source, tag.start),
      isOrphan,
      start: tag.start,
      end: tag.end,
    }))
    .filter((issue) => !isIgnored(issue.line, ignoreMap))
    .sort((a, b) => a.start - b.start);
}

export const unclosedBlockRule: DiagnosticRule = {
  code: CODE_UNCLOSED_BLOCK,
  setting: 'unclosedBlocks',
  defaultLevel: 'error',
  /**
   * Reports every block that is not properly closed.
   *
   * @param {RuleCollectContext} context - The document and where to put the results.
   * @returns {void} Nothing; errors are pushed to `out`.
   */
  collect({ source, document, ignoreMap, out }) {
    for (const issue of detectUnclosedBlocks(source, ignoreMap)) {
      out.push({
        range: {
          start: document.positionAt(issue.start),
          end: document.positionAt(issue.end),
        },
        message: issue.isOrphan
          ? `Unexpected "<% end_${issue.keyword} %>" - no matching open tag found.`
          : `"<% ${issue.keyword} %>" block is never closed with "<% end_${issue.keyword} %>".`,
        code: CODE_UNCLOSED_BLOCK,
        source: DIAGNOSTIC_SOURCE,
      });
    }
  },
};
