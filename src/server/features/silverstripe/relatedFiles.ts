/**
 * relatedFiles.ts
 *
 * Where "Go to Template or PHP Class" leads: from a template to the PHP that
 * renders it, and from PHP to the templates it renders.
 */

import * as path from 'path';
import type { Position } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { SILVERSTRIPE_LANGUAGE_ID } from '../../../shared/constants';
import type { RelatedFile } from '../../../shared/protocol';
import { parsePhp, renderCalls, type PhpClass } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import { describeTemplate, renderName } from '../indexer/templateIndex';
import { shortName } from '../template/memberNames';
import { findRenderedTemplates } from './phpTemplates';
import { findIncludeSites, includedAs } from './references';

/** The parts of the project that are needed here. */
type Indexes = Pick<Project, 'folders' | 'model' | 'php' | 'templates' | 'usages'>;

/**
 * Finds the files on the other side: PHP for a template, templates for PHP.
 *
 * @param {TextDocument} document - The document the user is in.
 * @param {Position} position - Position of the cursor.
 * @param {string} filePath - Absolute path of the document.
 * @param {Indexes} project - The project's indexes.
 * @param {(filePath: string) => string} readText - Text of a file, with unsaved changes.
 * @returns {RelatedFile[]} The files to go to, or an empty array when none are known.
 */
export function findRelatedFiles(
  document: TextDocument,
  position: Position,
  filePath: string,
  project: Indexes,
  readText: (filePath: string) => string
): RelatedFile[] {
  return document.languageId === SILVERSTRIPE_LANGUAGE_ID
    ? phpBehind(document, filePath, project, readText)
    : templatesOf(document, position, filePath, project);
}

/**
 * The classes that render a template.  For an include without any, the templates that
 * include it.
 *
 * @param {TextDocument} document - The template.
 * @param {string} filePath - Its absolute path.
 * @param {Indexes} project - The project's indexes.
 * @param {(filePath: string) => string} readText - Text of a file, with unsaved changes.
 * @returns {RelatedFile[]} The files to go to.
 */
function phpBehind(
  document: TextDocument,
  filePath: string,
  project: Indexes,
  readText: (filePath: string) => string
): RelatedFile[] {
  const { model, templates, folders } = project;
  const classes = model.renderersOf(filePath, document.getText()).flatMap((c) => model.classNamed(c) ?? []);
  if (classes.length > 0) {
    return classes.map((cls) => ({
      ...describe(cls.filePath, folders),
      label: shortName(cls.fqcn),
      position: whereRendered(cls, filePath, readText),
    }));
  }
  // An include belongs to whatever includes it.
  const name = includedAs(filePath);
  const sites = name === null ? [] : findIncludeSites(name, { templates });
  // Keep the first tag in each file.  A `Map` keeps the last entry for a key, so the list
  // is reversed before, and again after to restore the order.
  const first = new Map(sites.map((s) => [s.uri, s] as const).reverse());
  return [...first.values()]
    .reverse()
    .map(({ uri, range }) => ({ ...describe(URI.parse(uri).fsPath, folders), position: range.start }));
}

/**
 * The call that names the template, or the class when it is found by its name.
 *
 * @param {PhpClass} cls - The class that renders the template.
 * @param {string} template - Absolute path of the template.
 * @param {(filePath: string) => string} readText - Text of a file, with unsaved changes.
 * @returns {Position} Position of the name in the call, or of the class.
 */
function whereRendered(cls: PhpClass, template: string, readText: (filePath: string) => string): Position {
  const start = { line: cls.line, character: cls.character };
  const described = describeTemplate(template);
  // No code names the template, so the class is the best place.
  if (!described || !cls.templates.includes(described.name)) {
    return start;
  }
  try {
    const source = readText(cls.filePath);
    // The name may be written with or without its `Includes` or `Layout` folder.
    const wanted = [renderName(described), described.name];
    const call = renderCalls(source).find((c) => c.names[0] && wanted.includes(c.names[0].name));
    return call ? TextDocument.create('', 'php', 0, source).positionAt(call.names[0].start) : start;
  } catch {
    return start; // Deleted since it was indexed.
  }
}

/**
 * The template named at the cursor, else those of the class the cursor is in.
 *
 * @param {TextDocument} document - The PHP file.
 * @param {Position} position - Position of the cursor.
 * @param {string} filePath - Absolute path of the PHP file.
 * @param {Indexes} project - The project's indexes.
 * @returns {RelatedFile[]} The files to go to.
 */
function templatesOf(document: TextDocument, position: Position, filePath: string, project: Indexes): RelatedFile[] {
  const { php, templates, usages, folders } = project;
  // On a name such as `renderWith('App/Card')`: just that template.
  const named = findRenderedTemplates(document.getText(), document.offsetAt(position), project);
  if (named.length > 0) {
    return named.map((l) => describe(URI.parse(l.uri).fsPath, folders));
  }
  const classes = parsePhp(document.getText(), filePath);
  // Otherwise, the last class that starts at or above the cursor, or else the first in
  // the file.
  const current = classes.filter((c) => c.line <= position.line).pop() ?? classes[0];
  if (!current) {
    return [];
  }
  // A class without a template of its own uses its parent's.
  const chain = [current.fqcn, ...php.ancestry(current.fqcn).slice(1).map((c) => c.fqcn)];
  // The nearest class that renders anything.
  const files = chain.map((c) => usages.renderedBy(c)).find((f) => f.length > 0) ?? [];
  return files.filter((f) => templates.get(f)).map((f) => describe(f, folders));
}

/**
 * A file as it appears in the list the user picks from.
 *
 * @param {string} filePath - Absolute path of the file.
 * @param {readonly string[]} folders - Absolute paths of the workspace folders.
 * @returns {RelatedFile} The file with its name, and its path below the workspace folder.
 */
function describe(filePath: string, folders: readonly string[]): RelatedFile {
  const folder = folders.find((f) => filePath.startsWith(f + path.sep));
  return {
    uri: URI.file(filePath).toString(),
    label: path.basename(filePath),
    description: (folder ? path.relative(folder, filePath) : filePath).split(path.sep).join('/'),
  };
}
