/**
 * translate.ts — finds `<%t Some\Class.KEY "Default" %>` tags.
 */

import { scanTags } from '../../util/ssTags';

/** A translation tag.  `start` and `end` are those of the key. */
export interface TranslateTag {
  /** E.g. `App\Page.GREETING`. */
  key: string;
  start: number;
  end: number;
  /** Shown when no language file has the key. */
  hasDefault: boolean;
}

/**
 * SilverStripe only accepts `<%t`, with no space before the `t`.
 *
 * @param {string} source - Text of the template.
 * @returns {TranslateTag[]} The tags that have a key, in order.
 */
export function translateTags(source: string): TranslateTag[] {
  return scanTags(source).flatMap((tag) => {
    // Groups: space, key, and the opening quote of a default text if there is one.
    const m = source.startsWith('<%t', tag.start) && tag.keyword === 't'
      ? /^(\s+)([A-Za-z_\\][\w.\\]*)(\s*["'])?/.exec(tag.args)
      : null;
    if (!m) {
      return [];
    }
    const start = tag.argsStart + m[1].length;
    return { key: m[2], start, end: start + m[2].length, hasDefault: m[3] !== undefined };
  });
}

/**
 * The translation whose key is under the cursor.
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - Offset of the cursor.
 * @returns {TranslateTag | undefined} The tag, or undefined when the cursor is not on a
 *   key.
 */
export function translateTagAt(source: string, offset: number): TranslateTag | undefined {
  return translateTags(source).find((t) => offset >= t.start && offset <= t.end);
}
