/**
 * extractInclude.ts
 *
 * Moves selected markup into a new include and leaves `<% include %>` behind.
 *
 * An include keeps the current item, and `$Pos` and friends, but nothing else.
 * `$Up` and `$Top` stop at its edge, and arguments given to the template around
 * it are not passed on.  Those are found here, passed as arguments, and renamed
 * inside the new file, so the page renders the same as before.
 */

import type { ExtractIncludeSettings } from '../../settings';
import { matchBlocks, scanTags } from '../../util/ssTags';
import { maskSilverStripe } from '../../util/embeddedRegions';
import { scanHtml, type HtmlToken } from '../formatter/htmlTokens';
import { GLOBAL_VARIABLES, LOOP_VARIABLES } from '../template/builtins';
import { findLookups, type Segment } from '../template/lookup';
import { shortName } from '../template/memberNames';
import { scopedLookups, type ScopedLookup } from '../template/scopedLookups';
import type { TemplateModel, Type } from '../template/templateModel';
import { fileHeader, IncludeError } from './includeFile';

export interface Extraction {
  /** What the include tag replaces. */
  start: number;
  end: number;
  /** The `<% include %>` tag. */
  replacement: string;
  /** Contents of the new file. */
  content: string;
}

/** What can become an include: whole tags and blocks, not just text. */
export function extractableRange(source: string, from: number, to: number): { start: number; end: number } | null {
  const range = balancedRange(source, from, to);
  return range && /[<$]/.test(source.slice(range.start, range.end)) ? range : null;
}

/**
 * The selection without surrounding space, or null when it cuts through a tag,
 * a variable or a block.
 *
 * @param allowInTag Also accept part of an attribute's value, or whole attributes.
 */
export function balancedRange(
  source: string,
  from: number,
  to: number,
  allowInTag = false
): { start: number; end: number } | null {
  const selected = source.slice(from, to);
  const start = from + selected.length - selected.trimStart().length;
  const end = from + selected.trimEnd().length;
  if (start >= end) {
    return null;
  }
  const html = scanHtml(source).filter(
    (t) => t.kind !== 'raw' && !(allowInTag && isWithinTag(source, t, start, end))
  );
  const whole = [
    ...[...source.matchAll(/<%--[\s\S]*?--%>|<%[\s\S]*?%>/g)].map((m) => ({ start: m.index, end: m.index + m[0].length })),
    ...findLookups(source),
    ...html,
  ];
  const isCut = whole.some((t) => cuts(t, start) || cuts(t, end));
  if (isCut) {
    return null;
  }
  const tags = scanTags(source);
  const inside = tags.filter((t) => t.start >= start && t.end <= end);
  const { pairs, unclosed, orphans } = matchBlocks(source, tags);
  const splitsBlock =
    pairs.some(({ open, close }) => inside.includes(open) !== inside.includes(close)) ||
    [...unclosed, ...orphans].some((t) => inside.includes(t));
  // An `else` needs its `if` in the selection as well.
  const looseElse = inside.some(
    (t) =>
      /^else/.test(t.keyword) &&
      !pairs.some((p) => p.open.keyword === 'if' && p.open.start >= start && p.open.end <= t.start && p.close.start >= t.end)
  );
  return splitsBlock || looseElse ? null : { start, end };
}

const cuts = (token: { start: number; end: number }, at: number): boolean => at > token.start && at < token.end;

function isWithinTag(source: string, tag: HtmlToken, start: number, end: number): boolean {
  const isInside = tag.start + tag.name.length + 1 < start && end < tag.end;
  if (!isInside || (tag.kind !== 'open' && tag.kind !== 'void')) {
    return false;
  }
  const masked = maskSilverStripe(source);
  const selected = masked.slice(start, end);
  const outside = masked.slice(tag.start, start).replace(/"[^"]*"|'[^']*'/g, '');
  const quote = /["']/.exec(outside)?.[0];
  return quote
    ? !selected.includes(quote)
    : /\s$/.test(outside) && /^(?:[^"']|"[^"]*"|'[^']*')*$/.test(selected) && /^[\s/>]/.test(masked.slice(end));
}

export function extractInclude(
  source: string,
  filePath: string,
  range: { start: number; end: number },
  includeName: string,
  model: TemplateModel,
  settings: ExtractIncludeSettings,
  /** Arguments that templates including this one give it. */
  given: ReadonlySet<string> = new Set()
): Extraction {
  const { start, end } = range;
  const base = model.scopesAt(filePath, source, start);
  const args = new Map<string, { name: string; type: Type }>();
  const edits: { start: number; end: number; text: string }[] = [];

  /** Pass `expression`, reusing the argument if it is already passed. */
  const pass = (expression: string, preferred: string, type: Type): string => {
    const known = args.get(expression);
    if (known) {
      return known.name;
    }
    const taken = new Set([...args.values()].map((a) => a.name));
    let name = preferred;
    for (let i = 2; taken.has(name); i += 1) {
      name = `${preferred}${i}`;
    }
    args.set(expression, { name, type });
    return name;
  };

  let replacedUntil = 0;
  for (const lookup of scopedLookups(source, filePath, model)) {
    if (lookup.start < start || lookup.end > end || lookup.start < replacedUntil) {
      continue;
    }
    const need = whatItNeeds(lookup, base.length);
    const type = typeOf(lookup, model);
    if (need.kind === 'outside') {
      const { rest } = need;
      if (rest.length === 0) {
        throw new IncludeError(
          '"$Up" and "$Top" on their own can\'t be used in an include. Follow them with the field you need, such as "$Up.Title".'
        );
      }
      const name = pass(
        `$${source.slice(lookup.start, lookup.end)}`,
        lookup.segments.map((s) => s.name).join(''),
        type
      );
      edits.push({ start: lookup.start, end: lookup.end, text: need.isNested ? `Top.${name}` : name });
      replacedUntil = lookup.end;
    } else if (need.kind === 'base') {
      const { name } = need.first;
      const arg = base[base.length - 1].args.get(name);
      // `customise()` data is part of the item, so the include has it already.
      const isArgument = (arg !== undefined && !arg.data) || (base.length === 1 && given.has(name));
      const isBuiltin = [...GLOBAL_VARIABLES, ...LOOP_VARIABLES].some((v) => v.name === name);
      // A call has arguments of its own, so it stays a call.
      const isCall = source[need.first.end] === '(';
      if (isArgument || (settings.passArguments === 'all' && !isBuiltin && !isCall)) {
        pass(`$${name}`, name, model.resolve(base, [need.first])?.type ?? { classes: [], list: false });
      }
    }
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const passed = [...args].map(([expression, { name }]) => `${name}=${expression}`).join(', ');
  const body = dedent(applyEdits(source, start, end, edits), indentBefore(source, start));
  const documented = [...args.values()].map(({ name, type }) => ({ name, type: annotation(type) }));
  return {
    start,
    end,
    replacement: `<% include ${includeName}${passed ? ` ${passed}` : ''} %>`,
    content: fileHeader(documented, settings, eol) + body + eol,
  };
}

type Need =
  | { kind: 'inside' }
  /** Reads the item the include is given. */
  | { kind: 'base'; first: Segment }
  /** Goes past it.  `isNested` when read inside a block of the selection. */
  | { kind: 'outside'; rest: Segment[]; isNested: boolean };

function whatItNeeds({ segments, scopes }: ScopedLookup, baseDepth: number): Need {
  let at = scopes.length;
  let i = 0;
  for (; segments[i]?.name === 'Up' || segments[i]?.name === 'Top'; i += 1) {
    at = segments[i].name === 'Top' ? 1 : at - 1;
  }
  if (at < baseDepth) {
    return { kind: 'outside', rest: segments.slice(i), isNested: scopes.length > baseDepth };
  }
  return at === baseDepth && segments[i] ? { kind: 'base', first: segments[i] } : { kind: 'inside' };
}

function typeOf({ segments, scopes }: ScopedLookup, model: TemplateModel): Type {
  return model.resolve(scopes, segments)?.type ?? { classes: [], list: false };
}

/** A type as `@var` accepts it.  An inferred one is left out: writing it down would declare it. */
function annotation({ classes, list, isInferred }: Type): string {
  if (isInferred) {
    return '';
  }
  if (classes.length !== 1) {
    return list ? 'DataList' : '';
  }
  const name = classes[0].startsWith('SilverStripe\\ORM\\FieldType\\') ? shortName(classes[0]) : classes[0];
  return list ? `DataList<${name}>` : name;
}

function applyEdits(source: string, start: number, end: number, edits: { start: number; end: number; text: string }[]): string {
  let out = '';
  let last = start;
  for (const edit of edits) {
    out += source.slice(last, edit.start) + edit.text;
    last = edit.end;
  }
  return out + source.slice(last, end);
}

function indentBefore(source: string, offset: number): string {
  const line = source.slice(source.lastIndexOf('\n', offset - 1) + 1, offset);
  return /^[ \t]*/.exec(line)![0];
}

/** Remove the first line's indentation from the lines below it. */
function dedent(text: string, indent: string): string {
  return indent
    ? text.split('\n').map((line, i) => (i > 0 && line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n')
    : text;
}
