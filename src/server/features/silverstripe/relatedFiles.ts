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

type Indexes = Pick<Project, 'folders' | 'model' | 'php' | 'templates' | 'usages'>;

/** @param readText Text of a file, with unsaved changes. */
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
  const first = new Map(sites.map((s) => [s.uri, s] as const).reverse());
  return [...first.values()]
    .reverse()
    .map(({ uri, range }) => ({ ...describe(URI.parse(uri).fsPath, folders), position: range.start }));
}

/** The call that names the template, or the class when it is found by its name. */
function whereRendered(cls: PhpClass, template: string, readText: (filePath: string) => string): Position {
  const start = { line: cls.line, character: cls.character };
  const described = describeTemplate(template);
  if (!described || !cls.templates.includes(described.name)) {
    return start;
  }
  try {
    const source = readText(cls.filePath);
    const wanted = [renderName(described), described.name];
    const call = renderCalls(source).find((c) => c.names[0] && wanted.includes(c.names[0].name));
    return call ? TextDocument.create('', 'php', 0, source).positionAt(call.names[0].start) : start;
  } catch {
    return start; // Deleted since it was indexed.
  }
}

function templatesOf(document: TextDocument, position: Position, filePath: string, project: Indexes): RelatedFile[] {
  const { php, templates, usages, folders } = project;
  const named = findRenderedTemplates(document.getText(), document.offsetAt(position), project);
  if (named.length > 0) {
    return named.map((l) => describe(URI.parse(l.uri).fsPath, folders));
  }
  const classes = parsePhp(document.getText(), filePath);
  const current = classes.filter((c) => c.line <= position.line).pop() ?? classes[0];
  if (!current) {
    return [];
  }
  // A class without a template of its own uses its parent's.
  const chain = [current.fqcn, ...php.ancestry(current.fqcn).slice(1).map((c) => c.fqcn)];
  const files = chain.map((c) => usages.renderedBy(c)).find((f) => f.length > 0) ?? [];
  return files.filter((f) => templates.get(f)).map((f) => describe(f, folders));
}

function describe(filePath: string, folders: readonly string[]): RelatedFile {
  const folder = folders.find((f) => filePath.startsWith(f + path.sep));
  return {
    uri: URI.file(filePath).toString(),
    label: path.basename(filePath),
    description: (folder ? path.relative(folder, filePath) : filePath).split(path.sep).join('/'),
  };
}
