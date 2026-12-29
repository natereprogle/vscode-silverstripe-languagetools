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

export const CODE_UNRESOLVED_INCLUDE = 'SS_W002';

const INCLUDE_TAG_RE = /<%\s*include\s+([\w\\/]+)/g;

export interface UnresolvedIncludeIssue {
  templateName: string;
  line: number;
  offset: number;
}

export function detectUnresolvedIncludes(
  source: string,
  exists: (templateName: string) => boolean,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): UnresolvedIncludeIssue[] {
  return [...maskCommentsPreservingOffsets(source).matchAll(INCLUDE_TAG_RE)]
    .map((m) => {
      const offset = m.index + m[0].length - m[1].length;
      return { templateName: m[1], offset, line: lineAtOffset(source, offset) };
    })
    .filter((i) => !isIgnored(i.line, ignoreMap) && !exists(i.templateName));
}

export const unresolvedIncludeRule: DiagnosticRule = {
  code: CODE_UNRESOLVED_INCLUDE,
  setting: 'unresolvedIncludes',
  defaultLevel: 'warning',
  collect({ source, document, ignoreMap, out, project: { templates } }) {
    if (templates.size === 0) {
      return; // Not indexed yet, or a single file opened on its own.
    }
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
