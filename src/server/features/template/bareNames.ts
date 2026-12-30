/**
 * bareNames.ts
 *
 * Variables written without a `$`, as in `<% if Foo %>`.  SilverStripe still
 * reads these as variables, and a lot of older code uses them.
 */

import type { SsTag } from '../../util/ssTags';

/**
 * The first name in each `&&` / `||` part of a condition.  A bare name on the
 * right of a comparison (`$Status == Draft`) is a string in SilverStripe, so
 * adding `$` there would change the meaning.
 */
const CONDITION_RE = /(?:^|&&|\|\|)\s*(?:not\s+)?(?!(?:not|true|false|null)\b)([A-Za-z_]\w*)/gi;

/** The `if` / `unless` that make a cache block conditional are not variables. */
const FIRST_ARGUMENT_RE = /^\s*(?!(?:if|unless|true|false|null)\b)([A-Za-z_]\w*)/gi;

/** Which pattern finds the variables in each tag.  Tags left out have none. */
const ARGUMENT_PATTERNS: Partial<Record<string, RegExp>> = {
  if: CONDITION_RE,
  else_if: CONDITION_RE,
  loop: FIRST_ARGUMENT_RE,
  with: FIRST_ARGUMENT_RE,
  cached: FIRST_ARGUMENT_RE,
  uncached: FIRST_ARGUMENT_RE,
  cacheblock: FIRST_ARGUMENT_RE,
};

/** A double- or single-quoted string, with escaped quotes inside it. */
const QUOTED_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

/**
 * Finds the variables that a tag reads without a `$`.
 *
 * @param {SsTag} tag - The tag to look in.
 * @returns {{ name: string; offset: number }[]} Each name and its offset in the template.
 */
export function bareNames({ keyword, args, argsStart }: SsTag): { name: string; offset: number }[] {
  const pattern = ARGUMENT_PATTERNS[keyword];
  if (!pattern) {
    return [];
  }
  // Blank strings, keeping their length, so that words inside them do not count.
  const unquoted = args.replace(QUOTED_RE, (text) => '"'.repeat(text.length));
  return [...unquoted.matchAll(pattern)].map((m) => ({
    name: m[1],
    // The name is the last thing in the match, so count back from its end.
    offset: argsStart + m.index + m[0].length - m[1].length,
  }));
}
