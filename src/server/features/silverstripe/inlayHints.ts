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
  let shownUntil = 0;

  for (const { segments, scopes, start, end, tag } of scopedLookups(document.getText(), filePath, model)) {
    // An argument inside `$Image.Fill($Width)` would split the call in two.
    if (start < shownUntil) {
      continue;
    }
    shownUntil = end;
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
    const label = resolved.label === 'mixed' ? 'mixed' : typeLabel(type) || scalarLabel(resolved);
    if (!label) {
      continue;
    }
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

/** `string` or `?int`, which have no class but are still worth showing. */
function scalarLabel({ member, annotation, label }: Resolved): string {
  const written = annotation?.type || label || (member?.kind !== 'relation' && describe(member)) || '';
  return /^[?\w\\|]+$/.test(written) && !/^(?:mixed|void|static|self)$/.test(written)
    ? written.split('|').map(shortName).join(' | ')
    : '';
}

function describe(member: PhpMember | undefined): string | undefined {
  return member?.detail;
}
