/**
 * codeLens.ts
 *
 * The links above a template ("Rendered by PersonController", "Included in 4
 * templates") and above PHP classes and members ("Used in 3 templates").
 *
 * Clicking one runs `silverstripe.showReferences` in the client, because VS
 * Code's own command needs objects that can't be sent over the wire.
 */

import type { CodeLens, Location } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { SHOW_REFERENCES_COMMAND } from '../../../shared/protocol';
import { parsePhp } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import { shortName } from '../template/memberNames';
import { findIncludeSites, includedAs, startOf } from './references';

const MAX_NAMES = 3;

export function getTemplateLenses(
  document: TextDocument,
  filePath: string,
  { model, templates }: Pick<Project, 'model' | 'templates'>
): CodeLens[] {
  const lenses: CodeLens[] = [];
  const classes = model.renderersOf(filePath, document.getText());
  if (classes.length > 0) {
    const names = classes.slice(0, MAX_NAMES).map(shortName);
    const more = classes.length - names.length;
    const targets = classes.flatMap((c) => {
      const cls = model.classNamed(c);
      return cls ? startOf(cls.filePath, cls.line, cls.character) : [];
    });
    lenses.push(
      lens(document, 0, 0, `Rendered by ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`, targets)
    );
  }
  const name = includedAs(filePath);
  const sites = name === null ? [] : findIncludeSites(name, { templates });
  if (sites.length > 0) {
    lenses.push(lens(document, 0, 0, `Included in ${countTemplates(sites)}`, sites));
  }
  return lenses;
}

/** The document's own text is parsed, so the links stay in place while typing. */
export function getPhpLenses(
  document: TextDocument,
  filePath: string,
  { usages }: Pick<Project, 'usages'>
): CodeLens[] {
  const lenses: CodeLens[] = [];
  for (const cls of parsePhp(document.getText(), filePath)) {
    const rendered = usages.renderedBy(cls.fqcn);
    if (rendered.length > 0) {
      const title = `Renders ${plural(rendered.length, 'template')}`;
      lenses.push(lens(document, cls.line, cls.character, title, rendered.map((f) => startOf(f))));
    }
    const seen = new Set<string>();
    for (const member of cls.members) {
      // `$casting` repeats the name of the method it describes.
      const key = member.name.toLowerCase();
      const uses = seen.has(key) || member.kind === 'casting' ? [] : usages.ofMember(member);
      if (uses.length > 0) {
        seen.add(key);
        lenses.push(lens(document, member.line, member.character, `Used in ${countTemplates(uses)}`, uses));
      }
    }
  }
  return lenses;
}

function lens(document: TextDocument, line: number, character: number, title: string, targets: Location[]): CodeLens {
  const position = { line, character };
  return {
    range: { start: position, end: position },
    command: { title, command: SHOW_REFERENCES_COMMAND, arguments: [document.uri, position, targets] },
  };
}

function countTemplates(locations: readonly Location[]): string {
  return plural(new Set(locations.map((l) => l.uri)).size, 'template');
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
