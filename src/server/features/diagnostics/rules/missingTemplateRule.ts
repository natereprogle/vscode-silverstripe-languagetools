/**
 * missingTemplateRule.ts  —  SS_W007
 *
 * Warns in PHP when `renderWith('App/Crad')` names a template that isn't there.
 *
 * Only plain strings are checked: anything built at runtime could be right.  A
 * list is fine as long as one of its templates exists.  `setTemplate()` is left
 * out because classes that have nothing to do with SilverStripe have it too.
 */

import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { lineAtOffset } from '../../../util/offset';
import { renderCalls } from '../../indexer/phpParser';
import { renderName, type TemplateIndex } from '../../indexer/templateIndex';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';
import { closest } from './unknownVariableRule';

export const CODE_MISSING_TEMPLATE = 'SS_W007';

export interface MissingTemplateIssue {
  start: number;
  end: number;
  message: string;
}

export function detectMissingTemplates(
  source: string,
  templates: Pick<TemplateIndex, 'all' | 'canRender'>,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): MissingTemplateIssue[] {
  return renderCalls(source).flatMap(({ method, names, isList, isFixed }) => {
    const isKnownToFail =
      isFixed &&
      names.length > 0 &&
      method !== 'setTemplate' &&
      // The framework may not be installed here, so its templates can't be judged.
      !names.some((n) => n.name.startsWith('SilverStripe/') || templates.canRender(n.name, isList)) &&
      !isIgnored(lineAtOffset(source, names[0].start), ignoreMap);
    if (!isKnownToFail) {
      return [];
    }
    const message = isList && names.length > 1 ? 'None of these templates exist.' : describe(names[0].name, templates);
    return { start: names[0].start, end: names[names.length - 1].end, message };
  });
}

function describe(name: string, templates: Pick<TemplateIndex, 'all'>): string {
  const files = [...templates.all()];
  const sameName = files.filter((t) => t.name === name);
  if (sameName.some((t) => t.type === 'Layout')) {
    return `"${name}" only exists as a layout. Name the page around it as well, such as ['${name}', 'Page'].`;
  }
  const renderable = files.filter((t) => t.type !== 'Layout').map(renderName);
  const fileName = name.slice(name.lastIndexOf('/') + 1);
  const elsewhere = renderable.filter((n) => n.slice(n.lastIndexOf('/') + 1) === fileName);
  // An include needs its folder here, unlike in `<% include %>`.
  const include = sameName.find((t) => t.type === 'Includes');
  const suggestion = include
    ? renderName(include)
    : elsewhere.length === 1
      ? elsewhere[0]
      : closest(name, renderable);
  return `Template "${name}" could not be found.${suggestion ? ` Did you mean "${suggestion}"?` : ''}`;
}

export const missingTemplateRule: DiagnosticRule = {
  code: CODE_MISSING_TEMPLATE,
  setting: 'missingTemplates',
  defaultLevel: 'warning',
  language: 'php',
  collect({ source, document, ignoreMap, out, project: { templates } }) {
    if (templates.size === 0) {
      return; // Not indexed yet, or not a SilverStripe project.
    }
    for (const { start, end, message } of detectMissingTemplates(source, templates, ignoreMap)) {
      out.push({
        range: { start: document.positionAt(start), end: document.positionAt(end) },
        message,
        code: CODE_MISSING_TEMPLATE,
        source: DIAGNOSTIC_SOURCE,
      });
    }
  },
};
