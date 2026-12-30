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

/** How many classes "Rendered by" names before "and 2 more". */
const MAX_NAMES = 3;

/**
 * The links above the first line of a template.
 *
 * @param {TextDocument} document - The template.
 * @param {string} filePath - Its absolute path.
 * @param {Pick<Project, 'model' | 'templates'>} project - The project's indexes.
 * @returns {CodeLens[]} At most two links: who renders it, and who includes it.
 */
export function getTemplateLenses(
  document: TextDocument,
  filePath: string,
  { model, templates }: Pick<Project, 'model' | 'templates'>
): CodeLens[] {
  const lenses: CodeLens[] = [];
  // "Rendered by PersonController", which leads to the class.
  const classes = model.renderersOf(filePath, document.getText());
  if (classes.length > 0) {
    const names = classes.slice(0, MAX_NAMES).map(shortName);
    // Classes that did not fit in the title are still among the targets.
    const more = classes.length - names.length;
    const targets = classes.flatMap((c) => {
      const cls = model.classNamed(c);
      return cls ? startOf(cls.filePath, cls.line, cls.character) : [];
    });
    lenses.push(
      lens(document, 0, 0, `Rendered by ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`, targets)
    );
  }
  // "Included in 4 templates".  A layout can't be included, so it has no name here.
  const name = includedAs(filePath);
  const sites = name === null ? [] : findIncludeSites(name, { templates });
  if (sites.length > 0) {
    lenses.push(lens(document, 0, 0, `Included in ${countTemplates(sites)}`, sites));
  }
  return lenses;
}

/**
 * The document's own text is parsed, so the links stay in place while typing.
 *
 * @param {TextDocument} document - The PHP file.
 * @param {string} filePath - Its absolute path.
 * @param {Pick<Project, 'usages'>} project - The project's indexes.
 * @returns {CodeLens[]} Links for each class that renders a template and each member that
 *   a template uses.
 */
export function getPhpLenses(
  document: TextDocument,
  filePath: string,
  { usages }: Pick<Project, 'usages'>
): CodeLens[] {
  const lenses: CodeLens[] = [];
  for (const cls of parsePhp(document.getText(), filePath)) {
    // Above the class: the templates it renders.
    const rendered = usages.renderedBy(cls.fqcn);
    if (rendered.length > 0) {
      const title = `Renders ${plural(rendered.length, 'template')}`;
      lenses.push(lens(document, cls.line, cls.character, title, rendered.map((f) => startOf(f))));
    }
    // Above each member: the templates that use it.  Names are compared in lower case, as
    // PHP does for methods.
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

/**
 * Builds one link.
 *
 * @param {TextDocument} document - The document it is shown in.
 * @param {number} line - Line to show it above, from 0.
 * @param {number} character - Character on that line.
 * @param {string} title - The text of the link.
 * @param {Location[]} targets - The places to list when it is clicked.
 * @returns {CodeLens} The link.
 */
function lens(document: TextDocument, line: number, character: number, title: string, targets: Location[]): CodeLens {
  const position = { line, character };
  return {
    range: { start: position, end: position },
    command: { title, command: SHOW_REFERENCES_COMMAND, arguments: [document.uri, position, targets] },
  };
}

/**
 * Counts files rather than uses, as one template may use a member many times.
 *
 * @param {readonly Location[]} locations - Where something is used.
 * @returns {string} E.g. `3 templates`.
 */
function countTemplates(locations: readonly Location[]): string {
  return plural(new Set(locations.map((l) => l.uri)).size, 'template');
}

/**
 * Puts a number before a noun.
 *
 * @param {number} count - The number.
 * @param {string} noun - The noun in the singular.
 * @returns {string} E.g. `1 template` or `3 templates`.
 */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
