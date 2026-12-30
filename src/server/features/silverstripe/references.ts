/**
 * references.ts
 *
 * Find All References for PHP members, includes and template variables, from a
 * template or from the PHP class itself.  Only templates are searched: PHP
 * extensions already answer for PHP, and VS Code merges the two.
 */

import type { Location } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { scanTags } from '../../util/ssTags';
import { parsePhp, type PhpClass, type PhpMember } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import { describeTemplate, normaliseName } from '../indexer/templateIndex';
import { lookupAt } from '../template/lookup';
import { scopedLookups } from '../template/scopedLookups';
import { includeNameAt } from './definition';

type Indexes = Pick<Project, 'model' | 'templates' | 'usages'>;

/** @param live Unsaved text of open templates, by path. */
export function findTemplateReferences(
  source: string,
  offset: number,
  filePath: string,
  project: Indexes,
  live: ReadonlyMap<string, string>
): Location[] {
  const { model, usages } = project;
  const included = includeNameAt(source, offset);
  if (included) {
    return findIncludeSites(normaliseName(included), project, live);
  }
  const lookup = lookupAt(source, offset);
  const index = lookup?.segments.findIndex((s) => offset >= s.start && offset <= s.end) ?? -1;
  if (!lookup || index === -1 || !lookup.segments[index].name) {
    return [];
  }
  const target = model.resolve(model.scopesAt(filePath, source, offset), lookup.segments.slice(0, index + 1));
  if (target?.member) {
    return usages.ofMember(target.member, live);
  }

  // Arguments, `@var` and unknown names only mean something in this template.
  const { name } = lookup.segments[index];
  const document = TextDocument.create(URI.file(filePath).toString(), 'silverstripe', 0, source);
  return scopedLookups(source, filePath, model).flatMap(({ segments, scopes }) => {
    const at = segments.findIndex((s) => s.name === name);
    if (at === -1 || model.resolve(scopes, segments.slice(0, at + 1))?.member) {
      return [];
    }
    return location(document, segments[at].start, segments[at].end);
  });
}

/** Every `<% include %>` of a template, given the name it is included by. */
export function findIncludeSites(
  name: string,
  { templates }: Pick<Project, 'templates'>,
  live: ReadonlyMap<string, string> = new Map()
): Location[] {
  const texts = new Map(templates.includeSites(name).map((s) => [s.template.filePath, s.template.text]));
  live.forEach((text, filePath) => texts.set(filePath, text));
  return [...texts].flatMap(([filePath, text]) => {
    const document = TextDocument.create(URI.file(filePath).toString(), 'silverstripe', 0, text);
    return scanTags(text).flatMap((tag) => {
      const m = tag.keyword === 'include' ? /^(\s+)([\w\\/]+)/.exec(tag.args) : null;
      if (!m || normaliseName(m[2]) !== name) {
        return [];
      }
      const start = tag.argsStart + m[1].length;
      return location(document, start, start + m[2].length);
    });
  });
}

/** Templates that use the PHP member or class under the cursor. */
export function findPhpReferences(
  document: TextDocument,
  offset: number,
  filePath: string,
  { usages, templates }: Pick<Project, 'usages' | 'templates'>,
  live: ReadonlyMap<string, string>
): Location[] {
  const { line, character } = document.positionAt(offset);
  const isAt = (item: PhpMember | PhpClass, name: string): boolean =>
    item.line === line && character >= item.character && character <= item.character + name.length;

  for (const cls of parsePhp(document.getText(), filePath)) {
    if (isAt(cls, cls.shortName)) {
      return usages
        .renderedBy(cls.fqcn)
        .filter((f) => templates.get(f))
        .map((f) => startOf(f));
    }
    const member = cls.members.find((m) => isAt(m, m.name));
    if (member) {
      return usages.ofMember(member, live);
    }
  }
  return [];
}

export function startOf(filePath: string, line = 0, character = 0): Location {
  const position = { line, character };
  return { uri: URI.file(filePath).toString(), range: { start: position, end: position } };
}

/** The name other templates include this one by, or null if they can't. */
export function includedAs(filePath: string): string | null {
  const template = describeTemplate(filePath);
  return template && template.type !== 'Layout' ? template.name : null;
}

function location(document: TextDocument, start: number, end: number): Location {
  return {
    uri: document.uri,
    range: { start: document.positionAt(start), end: document.positionAt(end) },
  };
}
