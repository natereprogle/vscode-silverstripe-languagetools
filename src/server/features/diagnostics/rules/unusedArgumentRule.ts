/**
 * unusedArgumentRule.ts  —  SS_W006
 *
 * Warns about `<% include Card Titel=$Title %>` when `Card` never reads
 * `$Titel`.  SilverStripe ignores the argument, so the typo goes unnoticed.
 *
 * Any mention in the include counts as a use, even one that would really read
 * something else.  Arguments don't reach includes nested inside it, so those
 * don't count.  With several files of that name, such as one in each theme,
 * none of them may use it.
 */

import type { Range } from 'vscode-languageserver/node';

import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { lineAtOffset } from '../../../util/offset';
import { scanTags } from '../../../util/ssTags';
import type { TemplateFile, TemplateIndex } from '../../indexer/templateIndex';
import { parseVarAnnotations } from '../../template/annotations';
import { includeArguments } from '../../template/includeArguments';
import { allLookups, variablesUsed } from '../../template/lookup';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';
import { closest } from './unknownVariableRule';

export const CODE_UNUSED_ARGUMENT = 'SS_W006';

export interface UnusedArgumentIssue {
  include: string;
  name: string;
  start: number;
  end: number;
  /** What to delete to remove it, with its comma. */
  removal: { start: number; end: number };
  suggestion?: string;
}

/** Carried by the diagnostic for the quick fixes. */
export interface UnusedArgumentData {
  name: string;
  suggestion?: string;
  removal: Range;
}

export function detectUnusedArguments(
  source: string,
  templates: Pick<TemplateIndex, 'findIncludes'>,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): UnusedArgumentIssue[] {
  return scanTags(source).flatMap((tag) => {
    const parsed = tag.keyword === 'include' ? includeArguments(tag) : null;
    if (!parsed || parsed.arguments.length === 0) {
      return [];
    }
    const files = templates.findIncludes(parsed.include);
    if (files.length === 0) {
      return []; // SS_W002 reports that.
    }
    const used = new Set(files.flatMap(namesIn));
    const passed = parsed.arguments;
    return passed.flatMap(({ name, start, end, valueEnd }, i) => {
      if (used.has(name) || isIgnored(lineAtOffset(source, start), ignoreMap)) {
        return [];
      }
      const free = files
        .flatMap((f) => variablesUsed(f.text))
        .filter((n) => !passed.some((a) => a.name === n));
      return {
        include: parsed.include,
        name,
        start,
        end,
        removal: i > 0 ? { start: passed[i - 1].valueEnd, end: valueEnd } : { start, end: passed[1]?.start ?? valueEnd },
        suggestion: closest(name, free),
      };
    });
  });
}

/** Every name the template could read, including those it only declares. */
function namesIn({ text, filePath }: TemplateFile): string[] {
  const tags = scanTags(text);
  return [
    ...allLookups(text, tags).flatMap((l) => l.segments.map((s) => s.name)),
    ...parseVarAnnotations(text, filePath).map((v) => v.name),
    // Names can go without a `$` in tags.  What an include is passed is not read.
    ...tags.flatMap((t) => t.args.replace(/\w+\s*=(?!=)/g, ' ').match(/\w+/g) ?? []),
  ];
}

export const unusedArgumentRule: DiagnosticRule = {
  code: CODE_UNUSED_ARGUMENT,
  setting: 'unusedArguments',
  defaultLevel: 'warning',
  collect({ source, document, ignoreMap, out, project: { templates } }) {
    const range = ({ start, end }: { start: number; end: number }): Range => ({
      start: document.positionAt(start),
      end: document.positionAt(end),
    });
    for (const issue of detectUnusedArguments(source, templates, ignoreMap)) {
      const { include, name, suggestion, removal } = issue;
      const data: UnusedArgumentData = { name, suggestion, removal: range(removal) };
      out.push({
        range: range(issue),
        message: `"${include}" does not use "${name}".${suggestion ? ` Did you mean "${suggestion}"?` : ''}`,
        code: CODE_UNUSED_ARGUMENT,
        source: DIAGNOSTIC_SOURCE,
        data,
      });
    }
  },
};
