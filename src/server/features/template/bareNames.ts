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

const ARGUMENT_PATTERNS: Partial<Record<string, RegExp>> = {
  if: CONDITION_RE,
  else_if: CONDITION_RE,
  loop: FIRST_ARGUMENT_RE,
  with: FIRST_ARGUMENT_RE,
  cached: FIRST_ARGUMENT_RE,
  uncached: FIRST_ARGUMENT_RE,
  cacheblock: FIRST_ARGUMENT_RE,
};

const QUOTED_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

export function bareNames({ keyword, args, argsStart }: SsTag): { name: string; offset: number }[] {
  const pattern = ARGUMENT_PATTERNS[keyword];
  if (!pattern) {
    return [];
  }
  const unquoted = args.replace(QUOTED_RE, (text) => '"'.repeat(text.length));
  return [...unquoted.matchAll(pattern)].map((m) => ({
    name: m[1],
    offset: argsStart + m.index + m[0].length - m[1].length,
  }));
}
