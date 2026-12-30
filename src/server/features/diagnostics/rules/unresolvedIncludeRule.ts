/**
 * unresolvedIncludeRule.ts  —  SS_W002
 *
 * Warns when `<% include Name %>` matches no template in the project or its
 * installed SilverStripe packages.  Lookup follows SilverStripe: `NS/Card` is
 * `templates/NS/Includes/Card.ss`, then `templates/NS/Card.ss`.
 */


import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { lineAtOffset } from '../../../util/offset';
import { maskCommentsPreservingOffsets } from './commentMasking';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';

/** Diagnostic code of this rule. */
export const CODE_UNRESOLVED_INCLUDE = 'SS_W002';

/** The start of an `<% include %>` tag.  Group 1 is the template's name. */
const INCLUDE_TAG_RE = /<%\s*include\s+([\w\\/]+)/g;

/** An include whose template can't be found. */
export interface UnresolvedIncludeIssue {
  /** The name as written in the tag. */
  templateName: string;
  /** Line of the name, counted from 0. */
  line: number;
  /** Where the name starts. */
  offset: number;
}

/**
 * Finds the includes of templates that don't exist.
 *
 * @param {string} source - Text of the template.
 * @param {(templateName: string) => boolean} exists - Whether an include can be found by
 *   a name.
 * @param {IgnoreMap} ignoreMap - Lines on which nothing should be reported.
 * @returns {UnresolvedIncludeIssue[]} The includes, in document order.
 */
export function detectUnresolvedIncludes(
  source: string,
  exists: (templateName: string) => boolean,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): UnresolvedIncludeIssue[] {
  return [...maskCommentsPreservingOffsets(source).matchAll(INCLUDE_TAG_RE)]
    .map((m) => {
      // The name is the last thing matched, so count back from the end.
      const offset = m.index + m[0].length - m[1].length;
      return { templateName: m[1], offset, line: lineAtOffset(source, offset) };
    })
    .filter((i) => !isIgnored(i.line, ignoreMap) && !exists(i.templateName));
}

export const unresolvedIncludeRule: DiagnosticRule = {
  code: CODE_UNRESOLVED_INCLUDE,
  setting: 'unresolvedIncludes',
  defaultLevel: 'warning',
  /**
   * Reports includes that can't be found.
   *
   * @param {RuleCollectContext} context - The document, the project and where to put the
   *   results.
   * @returns {void} Nothing; warnings are pushed to `out`.
   */
  collect({ source, document, ignoreMap, out, project: { templates } }) {
    if (templates.size === 0) {
      return; // Not indexed yet, or a single file opened on its own.
    }
    /**
     * Whether an include can be found.
     *
     * @param {string} name - The name as written in the tag.
     * @returns {boolean} True when at least one file has that name.
     */
    const exists = (name: string): boolean => templates.findIncludes(name).length > 0;
    for (const issue of detectUnresolvedIncludes(source, exists, ignoreMap)) {
      out.push({
        range: {
          start: document.positionAt(issue.offset),
          end: document.positionAt(issue.offset + issue.templateName.length),
        },
        message: `Include template "${issue.templateName}" could not be resolved to an existing .ss file.`,
        code: CODE_UNRESOLVED_INCLUDE,
        source: DIAGNOSTIC_SOURCE,
      });
    }
  },
};
