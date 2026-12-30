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

/**
 * What can become an include: whole tags and blocks, not just text.
 *
 * @param {string} source - Text of the template.
 * @param {number} from - Offset where the selection starts.
 * @param {number} to - Offset where it ends.
 * @returns {{ start: number; end: number } | null} The range to extract, or null when the
 *   selection can't be an include.
 */
export function extractableRange(source: string, from: number, to: number): { start: number; end: number } | null {
  const range = balancedRange(source, from, to);
  // Without a tag or variable it is only text.
  return range && /[<$]/.test(source.slice(range.start, range.end)) ? range : null;
}

/**
 * The selection without surrounding space, or null when it cuts through a tag,
 * a variable or a block.
 *
 * @param {string} source - Text of the template.
 * @param {number} from - Offset where the selection starts.
 * @param {number} to - Offset where it ends.
 * @param {boolean} allowInTag - Also accept part of an attribute's value, or whole
 *   attributes.
 * @returns {{ start: number; end: number } | null} The trimmed range, or null.
 */
export function balancedRange(
  source: string,
  from: number,
  to: number,
  allowInTag = false
): { start: number; end: number } | null {
  // Leave out the space around the selection.
  const selected = source.slice(from, to);
  const start = from + selected.length - selected.trimStart().length;
  const end = from + selected.trimEnd().length;
  if (start >= end) {
    return null;
  }
  // Things the selection must not cut in two: comments, tags, variables and HTML tags.
  // With `allowInTag`, the HTML tag around the selection may be cut.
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
  // Blocks must be in the selection with both their tags, or not at all.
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

/**
 * Whether an offset falls inside a token rather than at its edge.
 *
 * @param {{ start: number; end: number }} token - The range of the token.
 * @param {number} at - The offset.
 * @returns {boolean} True when a cut at the offset would split the token.
 */
const cuts = (token: { start: number; end: number }, at: number): boolean => at > token.start && at < token.end;

/**
 * Whether the selection is inside one HTML tag and can be wrapped there: part of a quoted
 * value, or whole attributes.
 *
 * @param {string} source - Text of the template.
 * @param {HtmlToken} tag - The HTML tag.
 * @param {number} start - Offset where the selection starts.
 * @param {number} end - Offset where it ends.
 * @returns {boolean} True when a block can be put around the selection there.
 */
function isWithinTag(source: string, tag: HtmlToken, start: number, end: number): boolean {
  // After the `<` and the tag's name, and before its `>`.
  const isInside = tag.start + tag.name.length + 1 < start && end < tag.end;
  if (!isInside || (tag.kind !== 'open' && tag.kind !== 'void')) {
    return false;
  }
  // Quotes inside `<% %>` are not HTML quotes, so hide them.
  const masked = maskSilverStripe(source);
  const selected = masked.slice(start, end);
  // Drop the attributes that are complete before the selection.  A quote that is left has
  // not been closed, so the selection starts inside a value.
  const outside = masked.slice(tag.start, start).replace(/"[^"]*"|'[^']*'/g, '');
  const quote = /["']/.exec(outside)?.[0];
  // Inside a value, the selection must stay within it.  Outside, it must be whole
  // attributes with space around them.
  return quote
    ? !selected.includes(quote)
    : /\s$/.test(outside) && /^(?:[^"']|"[^"]*"|'[^']*')*$/.test(selected) && /^[\s/>]/.test(masked.slice(end));
}

/**
 * Works out the new file and the tag that replaces the selection.  Changes nothing itself:
 * `runExtractInclude` turns the result into an edit.
 *
 * @param {string} source - Text of the template.
 * @param {string} filePath - Absolute path of the template.
 * @param {{ start: number; end: number }} range - The range to extract, from {@link
 *   extractableRange}.
 * @param {string} includeName - Name to use in the include tag.
 * @param {TemplateModel} model - Works out what the variables stand for.
 * @param {ExtractIncludeSettings} settings - The project's settings for new includes.
 * @param {ReadonlySet<string>} given - Arguments that templates including this one give
 *   it.
 * @returns {Extraction} The include tag and the contents of the new file.
 * @throws {IncludeError} When the selection uses `$Up` or `$Top` on its own to get
 *   outside it.
 */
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
  // What is in scope where the include tag will be.  `args` maps each expression to the
  // argument it is passed as, and `edits` are the changes inside the new file.
  const base = model.scopesAt(filePath, source, start);
  const args = new Map<string, { name: string; type: Type }>();
  const edits: { start: number; end: number; text: string }[] = [];

  /**
   * Pass `expression`, reusing the argument if it is already passed.
   *
   * @param {string} expression - What to pass, e.g. `$Up.Title`.
   * @param {string} preferred - Name to use for the argument, if it is free.
   * @param {Type} type - Type of the value, for its `@var`.
   * @returns {string} The name of the argument.
   */
  const pass = (expression: string, preferred: string, type: Type): string => {
    const known = args.get(expression);
    if (known) {
      return known.name;
    }
    // Two expressions may want the same name, so number the later ones.
    const taken = new Set([...args.values()].map((a) => a.name));
    let name = preferred;
    for (let i = 2; taken.has(name); i += 1) {
      name = `${preferred}${i}`;
    }
    args.set(expression, { name, type });
    return name;
  };

  // A replaced variable may contain others in its arguments, which went with it.
  let replacedUntil = 0;
  for (const lookup of scopedLookups(source, filePath, model)) {
    // Skip variables outside the selection, and those inside one already replaced.
    if (lookup.start < start || lookup.end > end || lookup.start < replacedUntil) {
      continue;
    }
    const need = whatItNeeds(lookup, base.length);
    const type = typeOf(lookup, model);
    // `$Up.Title` becomes the argument `UpTitle`.
    if (need.kind === 'outside') {
      const { rest } = need;
      if (rest.length === 0) {
        throw new IncludeError(
          '"$Up" and "$Top" on their own can\'t be used in an include. Follow them with the field you need, such as "$Up.Title".'
        );
      }
      // Inside a block of the include, arguments are reached through `$Top`.
      const name = pass(
        `$${source.slice(lookup.start, lookup.end)}`,
        lookup.segments.map((s) => s.name).join(''),
        type
      );
      edits.push({ start: lookup.start, end: lookup.end, text: need.isNested ? `Top.${name}` : name });
      replacedUntil = lookup.end;
    } else if (need.kind === 'base') {
      // A plain `$Title` keeps its name, but may still have to be passed.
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

  // Put together the include tag and the new file, with the line breaks of the original.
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

/** Where a variable in the selection gets its value, relative to the include. */
type Need =
  /** Stays within the selection, so nothing is needed. */
  | { kind: 'inside' }
  /** Reads the item the include is given. */
  | { kind: 'base'; first: Segment }
  /** Goes past it.  `isNested` when read inside a block of the selection. */
  | { kind: 'outside'; rest: Segment[]; isNested: boolean };

/**
 * Counts `$Up` and `$Top` to see which scope a variable reaches.  `baseDepth` is how many
 * scopes surround the selection, the last of which the include keeps.
 *
 * @param {ScopedLookup} lookup - The variable and the scopes around it.
 * @param {number} baseDepth - How many scopes surround the selection.
 * @returns {Need} What the include needs for this variable.
 */
function whatItNeeds({ segments, scopes }: ScopedLookup, baseDepth: number): Need {
  // `at` is the depth reached: `$Top` goes to the outermost scope and `$Up` one level
  // out.
  let at = scopes.length;
  let i = 0;
  for (; segments[i]?.name === 'Up' || segments[i]?.name === 'Top'; i += 1) {
    at = segments[i].name === 'Top' ? 1 : at - 1;
  }
  // The include can't see that far.
  if (at < baseDepth) {
    return { kind: 'outside', rest: segments.slice(i), isNested: scopes.length > baseDepth };
  }
  return at === baseDepth && segments[i] ? { kind: 'base', first: segments[i] } : { kind: 'inside' };
}

/**
 * The type of a variable, or an unknown type when it can't be worked out.
 *
 * @param {ScopedLookup} lookup - The variable and the scopes around it.
 * @param {TemplateModel} model - Works out what it stands for.
 * @returns {Type} The type.
 */
function typeOf({ segments, scopes }: ScopedLookup, model: TemplateModel): Type {
  return model.resolve(scopes, segments)?.type ?? { classes: [], list: false };
}

/**
 * A type as `@var` accepts it.  An inferred one is left out: writing it down would declare it.
 *
 * @param {Type} type - The type to write.
 * @returns {string} The type, or an empty string when there is nothing certain to write.
 */
function annotation({ classes, list, isInferred }: Type): string {
  if (isInferred) {
    return '';
  }
  if (classes.length !== 1) {
    return list ? 'DataList' : '';
  }
  // Database fields are written by their short name, e.g. `DBVarchar`.
  const name = classes[0].startsWith('SilverStripe\\ORM\\FieldType\\') ? shortName(classes[0]) : classes[0];
  return list ? `DataList<${name}>` : name;
}

/**
 * The text from `start` to `end` with the edits made.  They must be in order.
 *
 * @param {string} source - Text of the template.
 * @param {number} start - Offset where the part to return starts.
 * @param {number} end - Offset where it ends.
 * @param {{ start: number; end: number; text: string }[]} edits - The replacements, with
 *   offsets in `source`.
 * @returns {string} The changed text.
 */
function applyEdits(source: string, start: number, end: number, edits: { start: number; end: number; text: string }[]): string {
  let out = '';
  let last = start;
  for (const edit of edits) {
    out += source.slice(last, edit.start) + edit.text;
    last = edit.end;
  }
  return out + source.slice(last, end);
}

/**
 * The indentation of the line an offset is on.
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - The offset.
 * @returns {string} The spaces and tabs at the start of the line, up to the offset.
 */
function indentBefore(source: string, offset: number): string {
  const line = source.slice(source.lastIndexOf('\n', offset - 1) + 1, offset);
  return /^[ \t]*/.exec(line)![0];
}

/**
 * Remove the first line's indentation from the lines below it.
 *
 * @param {string} text - The text to move.
 * @param {string} indent - Indentation of its first line in the original file.
 * @returns {string} The text.  Lines with less indentation stay as they are.
 */
function dedent(text: string, indent: string): string {
  return indent
    ? text.split('\n').map((line, i) => (i > 0 && line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n')
    : text;
}
