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

/**
 * Where the thing under the cursor is defined.  Checks in order: include name,
 * translation, variable.
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - Offset of the cursor.
 * @param {string} filePath - Absolute path of the template.
 * @param {Pick<Project, 'model' | 'php' | 'templates' | 'translations'>} project - The
 *   project's indexes.
 * @param {string} locale - Language to prefer for translations.
 * @returns {Location[]} The places, or an empty array when there are none.
 */
export function findDefinitions(
  source: string,
  offset: number,
  filePath: string,
  { model, php, templates, translations }: Pick<Project, 'model' | 'php' | 'templates' | 'translations'>,
  locale = 'en'
): Location[] {
  // `<% include App/Card %>` leads to the template files.
  const included = includeNameAt(source, offset);
  if (included) {
    return templates.findIncludes(included).map((t) => location(t.filePath));
  }

  // `<%t App\Page.GREETING %>` leads to the language file.
  const translated = translateTagAt(source, offset);
  if (translated) {
    const found = translations.find(translated.key, locale);
    // The chosen language is enough; the others would only be in the way.
    return found
      .filter((t) => t.locale === found[0].locale)
      .map((t) => location(t.filePath, t.line, t.character));
  }

  // Otherwise it has to be a variable.  Find which of its names the cursor is on.
  const lookup = lookupAt(source, offset);
  if (!lookup) {
    return [];
  }
  const index = lookup.segments.findIndex((s) => offset >= s.start && offset <= s.end);
  const { name } = lookup.segments[index];

  // `$Layout` prints the layout with the same name as this template.
  if (name === 'Layout' && index === 0) {
    const page = describeTemplate(filePath)?.name;
    return [...templates.all()]
      .filter((t) => t.type === 'Layout' && t.name === page)
      .map((t) => location(t.filePath));
  }

  // Work out what the name stands for, and go to where that is written.
  const scopes = model.scopesAt(filePath, source, offset);
  const resolved = model.resolve(scopes, lookup.segments.slice(0, index + 1));
  // Given by `customise()`: the key in PHP.
  if (resolved?.data) {
    const { filePath: file, line, character } = resolved.data;
    return [location(file, line, character, name.length)];
  }
  // Declared with `@var`: the comment.
  if (resolved?.annotation) {
    const { filePath: file, line, character } = resolved.annotation;
    return [location(file, line, character, name.length)];
  }
  // A PHP member.  Built-in variables have nowhere to go.
  if (resolved) {
    return resolved.member ? [memberLocation(resolved.member)] : [];
  }
  // The class is unknown, or adds this name dynamically: offer every match.
  return php.findMembersAnywhere(name).map(memberLocation);
}

/**
 * The template name under the cursor in `<% include Name %>`.
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - Offset of the cursor.
 * @returns {string | null} The name as written, or null when the cursor is not on one.
 */
export function includeNameAt(source: string, offset: number): string | null {
  const tag = scanTags(source).find((t) => offset > t.start && offset < t.end);
  // Groups: space before the name, the name.
  const m = tag?.keyword === 'include' ? /^(\s+)([\w\\/]+)/.exec(tag.args) : null;
  if (!tag || !m) {
    return null;
  }
  const start = tag.argsStart + m[1].length;
  return offset >= start && offset <= start + m[2].length ? m[2] : null;
}

/**
 * Where a PHP member is declared.
 *
 * @param {PhpMember} member - The member.
 * @returns {Location} The range of its name.
 */
function memberLocation(member: PhpMember): Location {
  return location(member.filePath, member.line, member.character, member.name.length);
}

/**
 * Builds a location on one line.
 *
 * @param {string} filePath - Absolute path of the file.
 * @param {number} line - Line, from 0.
 * @param {number} character - Character on that line, from 0.
 * @param {number} length - Length of the range.  0 for just a position.
 * @returns {Location} The location.
 */
function location(filePath: string, line = 0, character = 0, length = 0): Location {
  return {
    uri: URI.file(filePath).toString(),
    range: { start: { line, character }, end: { line, character: character + length } },
  };
}
