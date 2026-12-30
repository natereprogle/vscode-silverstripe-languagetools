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

/** Diagnostic code of this rule. */
export const CODE_MISSING_TEMPLATE = 'SS_W007';

/** A call whose templates don't exist.  `start` and `end` surround the names in it. */
export interface MissingTemplateIssue {
  start: number;
  end: number;
  message: string;
}

/**
 * Finds the calls in a PHP file that are certain to find no template.
 *
 * @param {string} source - Text of the PHP file.
 * @param {Pick<TemplateIndex, 'all' | 'canRender'>} templates - The project's templates.
 * @param {IgnoreMap} ignoreMap - Lines on which nothing should be reported.
 * @returns {MissingTemplateIssue[]} The issues, in document order.
 */
export function detectMissingTemplates(
  source: string,
  templates: Pick<TemplateIndex, 'all' | 'canRender'>,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): MissingTemplateIssue[] {
  return renderCalls(source).flatMap(({ method, names, isList, isFixed }) => {
    // Every condition has to hold: the names are plain strings, the call is
    // SilverStripe's, and none of the names can be rendered.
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
    // With several names there is no telling which one was meant to exist.
    const message = isList && names.length > 1 ? 'None of these templates exist.' : describe(names[0].name, templates);
    return { start: names[0].start, end: names[names.length - 1].end, message };
  });
}

/**
 * Explains why a template can't be rendered and suggests what was meant.
 *
 * @param {string} name - The name as PHP gives it, with `/` between its parts.
 * @param {Pick<TemplateIndex, 'all'>} templates - The project's templates.
 * @returns {string} The message to show.
 */
function describe(name: string, templates: Pick<TemplateIndex, 'all'>): string {
  const files = [...templates.all()];
  // The name may exist, but as a layout or include, which PHP can't render this way.
  const sameName = files.filter((t) => t.name === name);
  if (sameName.some((t) => t.type === 'Layout')) {
    return `"${name}" only exists as a layout. Name the page around it as well, such as ['${name}', 'Page'].`;
  }
  // Otherwise look for the same file in another folder, then for similar spelling.
  const renderable = files.filter((t) => t.type !== 'Layout').map(renderName);
  const fileName = name.slice(name.lastIndexOf('/') + 1);
  const elsewhere = renderable.filter((n) => n.slice(n.lastIndexOf('/') + 1) === fileName);
  // An include needs its folder here, unlike in `<% include %>`.
  const include = sameName.find((t) => t.type === 'Includes');
  // From most to least certain: the include of that name, the only file of that name, and
  // the closest name.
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
  /**
   * Reports templates that PHP renders but that aren't there.
   *
   * @param {RuleCollectContext} context - The document, the project and where to put the
   *   results.
   * @returns {void} Nothing; warnings are pushed to `out`.
   */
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
