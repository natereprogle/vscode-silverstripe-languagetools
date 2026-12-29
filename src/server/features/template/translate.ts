/**
 * translate.ts — finds `<%t Some\Class.KEY "Default" %>` tags.
 */

import { scanTags } from '../../util/ssTags';

export interface TranslateTag {
  key: string;
  start: number;
  end: number;
  /** Shown when no language file has the key. */
  hasDefault: boolean;
}

/** SilverStripe only accepts `<%t`, with no space before the `t`. */
export function translateTags(source: string): TranslateTag[] {
  return scanTags(source).flatMap((tag) => {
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

export function translateTagAt(source: string, offset: number): TranslateTag | undefined {
  return translateTags(source).find((t) => offset >= t.start && offset <= t.end);
}
