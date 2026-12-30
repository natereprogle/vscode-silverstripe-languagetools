/**
 * hover.ts — hover for template variables, includes and keywords.
 */

import type { Hover, Position } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { scanTags } from '../../util/ssTags';
import type { PhpMember } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import type { VarAnnotation } from '../template/annotations';
import { GLOBAL_VARIABLES, LOOP_VARIABLES, SCOPE_VARIABLES } from '../template/builtins';
import { lookupAt, type Lookup } from '../template/lookup';
import type { Type } from '../template/templateModel';
import { translateTagAt } from '../template/translate';
import { includeNameAt } from './definition';
import { findSilverStripeTagDefinition } from './keywords';

/** How many languages are shown for one translation. */
const MAX_LOCALES = 10;

/**
 * Checks what is under the cursor in order: include name, translation, variable, keyword.
 *
 * @param {TextDocument} document - The template.
 * @param {Position} position - Position of the mouse.
 * @param {string} filePath - Absolute path of the template.
 * @param {Pick<Project, 'model' | 'templates' | 'translations'>} project - The project's
 *   indexes.
 * @param {string} locale - Language to list first for translations.
 * @returns {Hover | null} The text to show, or null when there is nothing to say.
 */
export function provideSilverStripeHover(
  document: TextDocument,
  position: Position,
  filePath: string,
  { model, templates, translations }: Pick<Project, 'model' | 'templates' | 'translations'>,
  locale = 'en'
): Hover | null {
  const source = document.getText();
  const offset = document.offsetAt(position);

  // On an include name: the files it can load.
  const included = includeNameAt(source, offset);
  if (included) {
    const files = templates.findIncludes(included).map((t) => `\`${t.filePath}\``);
    return files.length > 0 ? markdown(files.join('\n\n')) : null;
  }

  // On a translation key: its text in each language.
  const translated = translateTagAt(source, offset);
  if (translated) {
    const lines = translations
      .find(translated.key, locale)
      .slice(0, MAX_LOCALES)
      .map((t) => `- \`${t.locale}\`: ${t.text}`);
    return {
      ...markdown([`**${translated.key}**`, lines.join('\n') || 'Not in any language file.'].join('\n\n')),
      range: { start: document.positionAt(translated.start), end: document.positionAt(translated.end) },
    };
  }

  // On a variable: what it is, where it comes from, and its type.
  const lookup = lookupAt(source, offset);
  if (lookup) {
    // Which name of `$A.B.C` is under the mouse.
    const index = lookup.segments.findIndex((s) => offset >= s.start && offset <= s.end);
    const segment = lookup.segments[index];
    if (!segment.name) {
      return null;
    }
    const scopes = model.scopesAt(filePath, source, offset);
    // Resolve up to and including that name.
    const resolved = model.resolve(scopes, lookup.segments.slice(0, index + 1));
    // Built-in variables only count as the first name.
    const builtin =
      index === 0 &&
      [...LOOP_VARIABLES, ...SCOPE_VARIABLES, ...GLOBAL_VARIABLES].find((v) => v.name === segment.name);
    // Say where it comes from: a PHP member, a `@var`, `customise()` data, or
    // SilverStripe itself.
    const parts = resolved?.member
      ? describeMember(resolved.member)
      : resolved?.annotation
        ? describeAnnotation(resolved.annotation)
        : resolved?.data
          ? [`Given to this template by \`${resolved.data.source}\``]
      : builtin
        ? [builtin.detail]
        : [];
    // Add the type.  `mixed` means several places give different types.
    const type = resolved && (describeType(resolved.type) || resolved.label);
    if (resolved?.label === 'mixed') {
      parts.push(`Type: \`mixed\`${resolved.type.classes.length > 0 ? `, including \`${type}\`` : ''}`);
    } else if (type) {
      parts.push(`Type: \`${type}\``);
    }
    const aside = remarkOn(lookup, index);
    if (aside) {
      parts.push(`*${aside}*`);
    }
    // The heading is the variable up to the name under the mouse.
    const path = lookup.segments.slice(0, index + 1).map((s) => s.name).join('.');
    return {
      ...markdown([`**$${path}**`, ...parts].join('\n\n')),
      range: { start: document.positionAt(segment.start), end: document.positionAt(segment.end) },
    };
  }

  // On a keyword such as `loop`: its documentation.
  const tag = scanTags(source).find((t) => offset > t.start && offset <= t.argsStart);
  const definition = tag && findSilverStripeTagDefinition(tag.keyword);
  return definition
    ? {
        ...markdown(`**${definition.keyword}**  \n${definition.detail}\n\n${definition.documentation}`),
        range: {
          start: document.positionAt(tag.argsStart - tag.keyword.length),
          end: document.positionAt(tag.argsStart),
        },
      }
    : null;
}

/**
 * For those who go looking.  Only ever shown here, never as a warning.
 *
 * @param {Lookup} lookup - The variable under the mouse.
 * @param {number} index - Which of its names is under the mouse.
 * @returns {string | null} The remark, or null for ordinary variables.
 */
function remarkOn({ segments }: Lookup, index: number): string | null {
  const names = segments.map((s) => s.name);
  if (names[index] === 'Up' && names.slice(0, 4).every((n) => n === 'Up') && names.length >= 4) {
    return "It's `$Up` all the way up.";
  }
  return names[index] === 'Top' && names[0] === 'Top' && names[1] === 'Top' ? "You're already at the top." : null;
}

/**
 * Describes a PHP member.
 *
 * @param {PhpMember} member - The member.
 * @returns {string[]} Paragraphs: its class, name and type, then its documentation if it
 *   has any.
 */
function describeMember(member: PhpMember): string[] {
  const label = member.kind === 'method' ? `${member.name}()` : member.name;
  return [
    `\`${member.owner}::${label}\`${member.detail ? ` - \`${member.detail}\`` : ''}`,
    ...(member.doc ? [member.doc] : []),
  ];
}

/**
 * Describes a variable declared with `@var`.
 *
 * @param {VarAnnotation} annotation - The declaration.
 * @returns {string[]} Paragraphs: the type, then the description if there is one.
 */
function describeAnnotation({ type, doc }: VarAnnotation): string[] {
  return [`Declared with \`@var\`${type ? ` - \`${type}\`` : ''}`, ...(doc ? [doc] : [])];
}

/**
 * A type in words, or an empty string when nothing is known.
 *
 * @param {Type} type - The type to describe.
 * @returns {string} E.g. `App\Post` or `list of App\Post`.
 */
function describeType({ classes, list }: Type): string {
  const names = classes.join(' | ');
  return list ? `list of ${names || 'unknown items'}` : names;
}

/**
 * Wraps Markdown text as a hover.
 *
 * @param {string} value - The Markdown.
 * @returns {Hover} The hover, without a range.
 */
function markdown(value: string): Hover {
  return { contents: { kind: 'markdown', value } };
}
