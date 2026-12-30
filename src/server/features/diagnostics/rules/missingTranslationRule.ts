/**
 * missingTranslationRule.ts  —  SS_W005
 *
 * Warns when `<%t Some.KEY %>` has no default text and no language file has the
 * key, so there is nothing to show.  A default makes a missing key harmless.
 */

import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { lineAtOffset } from '../../../util/offset';
import { translateTags, type TranslateTag } from '../../template/translate';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';

/** Diagnostic code of this rule. */
export const CODE_MISSING_TRANSLATION = 'SS_W005';

/**
 * Finds the `<%t %>` tags that would print nothing.
 *
 * @param {string} source - Text of the template.
 * @param {(key: string) => boolean} exists - Whether any language file has a key.
 * @param {IgnoreMap} ignoreMap - Lines on which nothing should be reported.
 * @returns {TranslateTag[]} The tags, in document order.
 */
export function detectMissingTranslations(
  source: string,
  exists: (key: string) => boolean,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): TranslateTag[] {
  return translateTags(source).filter(
    (t) => !t.hasDefault && !exists(t.key) && !isIgnored(lineAtOffset(source, t.start), ignoreMap)
  );
}

export const missingTranslationRule: DiagnosticRule = {
  code: CODE_MISSING_TRANSLATION,
  setting: 'missingTranslations',
  defaultLevel: 'warning',
  /**
   * Reports translations without any text.
   *
   * @param {RuleCollectContext} context - The document, the project and where to put the
   *   results.
   * @returns {void} Nothing; warnings are pushed to `out`.
   */
  collect({ source, document, ignoreMap, out, project: { templates, translations } }) {
    if (templates.size === 0) {
      return; // Not indexed yet, or a single file opened on its own.
    }
    for (const { key, start, end } of detectMissingTranslations(source, (k) => translations.exists(k), ignoreMap)) {
      out.push({
        range: { start: document.positionAt(start), end: document.positionAt(end) },
        message: `No language file has "${key}", and there is no default text. Add the key, or a default: <%t ${key} "Text" %>.`,
        code: CODE_MISSING_TRANSLATION,
        source: DIAGNOSTIC_SOURCE,
      });
    }
  },
};
