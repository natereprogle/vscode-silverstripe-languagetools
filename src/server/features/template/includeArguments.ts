/**
 * includeArguments.ts — the `Title=$Heading` pairs in an `<% include %>` tag.
 */

import type { SsTag } from '../../util/ssTags';

/** One `Name=value` pair.  All offsets are in the template. */
export interface IncludeArgument {
  name: string;
  /** Start of the name. */
  start: number;
  /** End of the name. */
  end: number;
  /** End of the value. */
  valueEnd: number;
}

/** A double- or single-quoted string, with escaped quotes inside it. */
const QUOTED_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

/**
 * Splits an include tag into the template's name and its arguments.
 *
 * @param {SsTag} tag - An `<% include %>` tag.
 * @returns {{ include: string; arguments: IncludeArgument[] } | null} The name as written
 *   and the arguments in order, or null when the tag has no name yet.
 */
export function includeArguments({ args, argsStart }: SsTag): { include: string; arguments: IncludeArgument[] } | null {
  // Strings are blanked: `Url="/?a=1, b=2"` is one argument.
  const masked = args.replace(QUOTED_RE, (s) => '"'.repeat(s.length));
  // The name comes first: `<% include App/Card Title=$Heading %>`.
  const include = /^\s+([\w\\/]+)/.exec(masked);
  if (!include) {
    return null;
  }
  // Walk the rest and cut it at each comma.  `depth` counts open parentheses, because the
  // comma in `Image=$Photo.Fill(300, 200)` does not separate arguments.
  const found: IncludeArgument[] = [];
  let depth = 0;
  let from = include[0].length;
  for (let i = from; i <= masked.length; i += 1) {
    // The end of the tag finishes the last argument just as a comma would.
    if (i === masked.length || (masked[i] === ',' && depth === 0)) {
      const part = masked.slice(from, i);
      // Groups: space before the name, the name.
      const name = /^(\s*)(\w+)\s*=/.exec(part);
      if (name) {
        const start = argsStart + from + name[1].length;
        found.push({ name: name[2], start, end: start + name[2].length, valueEnd: argsStart + from + part.trimEnd().length });
      }
      // The next argument starts after the comma.
      from = i + 1;
    } else if (masked[i] === '(') {
      depth += 1;
    } else if (masked[i] === ')') {
      depth -= 1;
    }
  }
  return { include: include[1], arguments: found };
}
