/**
 * unknownVariableRule.ts  —  SS_H002
 *
 * Points out `$Titel` when the class only has `$Title`.  SilverStripe prints
 * nothing for a name it can't find, so typos are otherwise invisible.
 *
 * It only speaks up when everything the name could come from is known: the
 * classes are declared, linked and fully indexed, nothing answers names at runtime
 * (`__get`, `customise($data)`), no subclass has it, and no project code gives
 * a template something by that name.
 */

import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { lineAtOffset } from '../../../util/offset';
import { findMember, type PhpIndex } from '../../indexer/phpIndex';
import { isVendor } from '../../indexer/usageIndex';
import { GLOBAL_VARIABLES, LOOP_VARIABLES, SCOPE_VARIABLES, UNLISTED_GLOBALS } from '../../template/builtins';
import { shortName, templateName } from '../../template/memberNames';
import type { ScopedLookup } from '../../template/scopedLookups';
import type { Resolved, TemplateModel, Type } from '../../template/templateModel';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';

export const CODE_UNKNOWN_VARIABLE = 'SS_H002';

export interface UnknownVariableIssue {
  name: string;
  start: number;
  end: number;
  classes: string[];
  suggestion?: string;
  /** Whether a `@var` comment could declare it. */
  canDeclare: boolean;
}

/** Carried by the diagnostic for the quick fixes. */
export type UnknownVariableData = Pick<UnknownVariableIssue, 'name' | 'suggestion' | 'canDeclare'>;

const BUILTINS = new Set(
  [...GLOBAL_VARIABLES, ...LOOP_VARIABLES, ...SCOPE_VARIABLES]
    .map((v) => v.name)
    .concat(UNLISTED_GLOBALS)
    .map((n) => n.toLowerCase())
);

/** Framework classes specific enough to judge.  Others stand in for subclasses. */
const CONCRETE = new Set(['SilverStripe\\Assets\\Image', 'SilverStripe\\Security\\Member', 'SilverStripe\\SiteConfig\\SiteConfig']);

export function detectUnknownVariables(
  source: string,
  lookups: readonly ScopedLookup[],
  model: TemplateModel,
  php: PhpIndex,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): UnknownVariableIssue[] {
  const issues: UnknownVariableIssue[] = [];
  for (const { scopes, segments } of lookups) {
    if (scopes.some((s) => s.partial)) {
      continue;
    }
    for (let i = 0; i < segments.length; i += 1) {
      const { name, start, end } = segments[i];
      if (model.resolve(scopes, segments.slice(0, i + 1))) {
        continue;
      }
      const owner = model.resolve(scopes, segments.slice(0, i));
      const isMistake =
        owner &&
        name &&
        !(owner.scope && BUILTINS.has(name.toLowerCase())) &&
        !isIgnored(lineAtOffset(source, start), ignoreMap) &&
        isMissing(name, owner.type, model, php);
      if (isMistake) {
        issues.push({
          name,
          start,
          end,
          classes: owner.type.classes,
          suggestion: closest(name, namesFor(owner, model)),
          canDeclare: owner.scope === scopes[0],
        });
      }
      break; // Nothing after it can be resolved either.
    }
  }
  return issues;
}

function isMissing(name: string, type: Type, model: TemplateModel, php: PhpIndex): boolean {
  if (type.list || type.isInferred || type.classes.length === 0 || php.mayProvide(name)) {
    return false;
  }
  // `$AuthorID` and `$AuthorClass` come with `has_one = ['Author' => ...]`.
  const relation = /^(\w+)(?:ID|Class)$/.exec(name)?.[1];
  if (relation && findMember(model.membersOf(type), relation)?.kind === 'relation') {
    return false;
  }
  return type.classes.every(
    (c) =>
      canJudge(c, php) &&
      php.isFullyKnown(c) &&
      // `Page.ss` also renders subclasses, and a list of pages holds them.
      !php.descendants(c).some((d) => !php.isFullyKnown(d.fqcn) || findMember(php.members(d.fqcn), name))
  );
}

function canJudge(fqcn: string, php: PhpIndex): boolean {
  if (fqcn.startsWith('SilverStripe\\ORM\\FieldType\\')) {
    // Composite fields such as Money name their parts in config.
    const chain = php.ancestry(fqcn).map((c) => c.shortName);
    return chain[0] !== 'DBField' && !chain.includes('DBComposite');
  }
  const cls = php.get(fqcn);
  return CONCRETE.has(fqcn) || (cls !== undefined && !isVendor(cls.filePath));
}

function namesFor({ type, scope }: Resolved, model: TemplateModel): string[] {
  const names = model.membersOf(type).flatMap((m) => templateName(m) ?? []);
  return scope
    ? [...scope.args.keys(), ...names, ...[...LOOP_VARIABLES, ...GLOBAL_VARIABLES].map((v) => v.name)]
    : names;
}

/** The nearest name, if it is near enough to be what was meant. */
export function closest(name: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDistance = name.length <= 4 ? 2 : 3; // One or two edits.
  for (const candidate of candidates) {
    const distance = editDistance(name.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/** Insertions, deletions, replacements and swapped neighbours. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) {
    return Infinity;
  }
  let older: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], older[j - 2] + 1);
      }
    }
    older = previous;
    previous = row;
  }
  return previous[b.length];
}

export const unknownVariableRule: DiagnosticRule = {
  code: CODE_UNKNOWN_VARIABLE,
  setting: 'unknownVariables',
  defaultLevel: 'hint',
  collect({ source, document, ignoreMap, out, project, lookups }) {
    if (!project.knowsPhp) {
      return;
    }
    const issues = detectUnknownVariables(source, lookups(), project.model, project.php, ignoreMap);
    for (const { name, start, end, classes, suggestion, canDeclare } of issues) {
      const owners = classes.map(shortName).join(' or ');
      const advice = suggestion
        ? ` Did you mean "${suggestion}"?`
        : canDeclare
          ? ` If it is set at runtime, declare it with <%-- @var $${name} --%>.`
          : '';
      const data: UnknownVariableData = { name, suggestion, canDeclare };
      out.push({
        range: { start: document.positionAt(start), end: document.positionAt(end) },
        message: `"${name}" was not found on ${owners}, so nothing is printed.${advice}`,
        code: CODE_UNKNOWN_VARIABLE,
        source: DIAGNOSTIC_SOURCE,
        data,
      });
    }
  },
};
