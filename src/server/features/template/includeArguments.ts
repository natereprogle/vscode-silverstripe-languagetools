/**
 * includeArguments.ts — the `Title=$Heading` pairs in an `<% include %>` tag.
 */

import type { SsTag } from '../../util/ssTags';

export interface IncludeArgument {
  name: string;
  start: number;
  /** End of the name. */
  end: number;
  /** End of the value. */
  valueEnd: number;
}

const QUOTED_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

export function includeArguments({ args, argsStart }: SsTag): { include: string; arguments: IncludeArgument[] } | null {
  // Strings are blanked: `Url="/?a=1, b=2"` is one argument.
  const masked = args.replace(QUOTED_RE, (s) => '"'.repeat(s.length));
  const include = /^\s+([\w\\/]+)/.exec(masked);
  if (!include) {
    return null;
  }
  const found: IncludeArgument[] = [];
  let depth = 0;
  let from = include[0].length;
  for (let i = from; i <= masked.length; i += 1) {
    if (i === masked.length || (masked[i] === ',' && depth === 0)) {
      const part = masked.slice(from, i);
      const name = /^(\s*)(\w+)\s*=/.exec(part);
      if (name) {
        const start = argsStart + from + name[1].length;
        found.push({ name: name[2], start, end: start + name[2].length, valueEnd: argsStart + from + part.trimEnd().length });
      }
      from = i + 1;
    } else if (masked[i] === '(') {
      depth += 1;
    } else if (masked[i] === ')') {
      depth -= 1;
    }
  }
  return { include: include[1], arguments: found };
}
