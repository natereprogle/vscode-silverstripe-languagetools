/**
 * inlayHints.ts
 *
 * Shows the type of a variable next to it: `<% loop $Posts %>` reads as
 * `<% loop $Posts: Post %>`.  Unknown types show nothing, which makes it easy
 * to see where a template could use a `@var`.
 */

import { InlayHintKind, type InlayHint, type Range } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import type { SilverStripeSettings } from '../../settings';
import type { PhpMember } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import { shortName, typeLabel } from '../template/memberNames';
import { scopedLookups } from '../template/scopedLookups';
import type { Resolved } from '../template/templateModel';

/**
 * The types to show in the visible part of a template.
 *
 * @param {TextDocument} document - The template.
 * @param {Range} range - The part to give hints for.
 * @param {string} filePath - Absolute path of the template.
 * @param {Pick<Project, 'model'>} project - The project's indexes.
 * @param {SilverStripeSettings['inlayHints']} settings - Which kinds of hints are turned
 *   on.
 * @returns {InlayHint[]} One hint after each variable whose type is known.
 */
export function getInlayHints(
  document: TextDocument,
  range: Range,
  filePath: string,
  { model }: Pick<Project, 'model'>,
  settings: SilverStripeSettings['inlayHints']
): InlayHint[] {
  const from = document.offsetAt(range.start);
  const to = document.offsetAt(range.end);
  const hints: InlayHint[] = [];
  // End of the last variable looked at.
  let shownUntil = 0;

  for (const { segments, scopes, start, end, tag } of scopedLookups(document.getText(), filePath, model)) {
    // An argument inside `$Image.Fill($Width)` would split the call in two.
    if (start < shownUntil) {
      continue;
    }
    shownUntil = end;
    // Skip what is out of view or turned off.
    if (end < from || start > to || !isWanted(tag?.keyword, settings)) {
      continue;
    }
    const resolved = model.resolve(scopes, segments);
    if (!resolved) {
      continue;
    }
    const isLoop = tag?.keyword === 'loop' || tag?.keyword === 'control';
    // Inside a loop the scope is one item, so that is the type to show.
    const type = isLoop ? { ...resolved.type, list: false } : resolved.type;
    // Prefer the class, then a plain type such as `string`.
    const label = resolved.label === 'mixed' ? 'mixed' : typeLabel(type) || scalarLabel(resolved);
    if (!label) {
      continue;
    }
    // With exactly one class, the hint links to it.
    const cls = type.classes.length === 1 ? model.classNamed(type.classes[0]) : undefined;
    hints.push({
      position: document.positionAt(end),
      kind: InlayHintKind.Type,
      label: [
        { value: ': ' },
        {
          value: label,
          tooltip: type.classes.join(' | ') || undefined,
          location: cls && {
            uri: URI.file(cls.filePath).toString(),
            range: {
              start: { line: cls.line, character: cls.character },
              end: { line: cls.line, character: cls.character + cls.shortName.length },
            },
          },
        },
      ],
    });
  }
  return hints;
}

/**
 * Whether the settings ask for a hint in this kind of tag.
 *
 * @param {string | undefined} keyword - Keyword of the tag, or undefined for a variable
 *   outside tags.
 * @param {SilverStripeSettings['inlayHints']} settings - Which kinds of hints are turned
 *   on.
 * @returns {boolean} True to show the hint.
 */
function isWanted(keyword: string | undefined, settings: SilverStripeSettings['inlayHints']): boolean {
  switch (keyword) {
    case 'loop':
    case 'control':
    case 'with':
      return settings.loops;
    case 'if':
    case 'else_if':
      return settings.conditions;
    case undefined:
      return settings.variables;
    default:
      return false;
  }
}

/**
 * `string` or `?int`, which have no class but are still worth showing.
 *
 * @param {Resolved} resolved - What the variable stands for.
 * @returns {string} The label, or an empty string when there is nothing useful to show.
 */
function scalarLabel({ member, annotation, label }: Resolved): string {
  // The first of: the `@var`, what PHP was found to give, the member's own type.  The
  // detail of a relation is a config name such as `has_one`, not a type.
  const written = annotation?.type || label || (member?.kind !== 'relation' && describe(member)) || '';
  // Only plain types.  `mixed` and `void` say nothing.
  return /^[?\w\\|]+$/.test(written) && !/^(?:mixed|void|static|self)$/.test(written)
    ? written.split('|').map(shortName).join(' | ')
    : '';
}

/**
 * The type of a member as PHP or its config has it.
 *
 * @param {PhpMember | undefined} member - The member, if there is one.
 * @returns {string | undefined} The type as written, or undefined.
 */
function describe(member: PhpMember | undefined): string | undefined {
  return member?.detail;
}
