/**
 * definition.ts — go-to-definition for variables and includes.
 */

import type { Location } from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';

import { scanTags } from '../../util/ssTags';
import type { PhpMember } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import { describeTemplate } from '../indexer/templateIndex';
import { lookupAt } from '../template/lookup';
import { translateTagAt } from '../template/translate';

export function findDefinitions(
  source: string,
  offset: number,
  filePath: string,
  { model, php, templates, translations }: Pick<Project, 'model' | 'php' | 'templates' | 'translations'>,
  locale = 'en'
): Location[] {
  const included = includeNameAt(source, offset);
  if (included) {
    return templates.findIncludes(included).map((t) => location(t.filePath));
  }

  const translated = translateTagAt(source, offset);
  if (translated) {
    const found = translations.find(translated.key, locale);
    // The chosen language is enough; the others would only be in the way.
    return found
      .filter((t) => t.locale === found[0].locale)
      .map((t) => location(t.filePath, t.line, t.character));
  }

  const lookup = lookupAt(source, offset);
  if (!lookup) {
    return [];
  }
  const index = lookup.segments.findIndex((s) => offset >= s.start && offset <= s.end);
  const { name } = lookup.segments[index];

  if (name === 'Layout' && index === 0) {
    const page = describeTemplate(filePath)?.name;
    return [...templates.all()]
      .filter((t) => t.type === 'Layout' && t.name === page)
      .map((t) => location(t.filePath));
  }

  const scopes = model.scopesAt(filePath, source, offset);
  const resolved = model.resolve(scopes, lookup.segments.slice(0, index + 1));
  if (resolved?.data) {
    const { filePath: file, line, character } = resolved.data;
    return [location(file, line, character, name.length)];
  }
  if (resolved?.annotation) {
    const { filePath: file, line, character } = resolved.annotation;
    return [location(file, line, character, name.length)];
  }
  if (resolved) {
    return resolved.member ? [memberLocation(resolved.member)] : [];
  }
  // The class is unknown, or adds this name dynamically: offer every match.
  return php.findMembersAnywhere(name).map(memberLocation);
}

/** The template name under the cursor in `<% include Name %>`. */
export function includeNameAt(source: string, offset: number): string | null {
  const tag = scanTags(source).find((t) => offset > t.start && offset < t.end);
  const m = tag?.keyword === 'include' ? /^(\s+)([\w\\/]+)/.exec(tag.args) : null;
  if (!tag || !m) {
    return null;
  }
  const start = tag.argsStart + m[1].length;
  return offset >= start && offset <= start + m[2].length ? m[2] : null;
}

function memberLocation(member: PhpMember): Location {
  return location(member.filePath, member.line, member.character, member.name.length);
}

function location(filePath: string, line = 0, character = 0, length = 0): Location {
  return {
    uri: URI.file(filePath).toString(),
    range: { start: { line, character }, end: { line, character: character + length } },
  };
}
