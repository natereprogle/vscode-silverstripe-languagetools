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

const MAX_LOCALES = 10;

export function provideSilverStripeHover(
  document: TextDocument,
  position: Position,
  filePath: string,
  { model, templates, translations }: Pick<Project, 'model' | 'templates' | 'translations'>,
  locale = 'en'
): Hover | null {
  const source = document.getText();
  const offset = document.offsetAt(position);

  const included = includeNameAt(source, offset);
  if (included) {
    const files = templates.findIncludes(included).map((t) => `\`${t.filePath}\``);
    return files.length > 0 ? markdown(files.join('\n\n')) : null;
  }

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

  const lookup = lookupAt(source, offset);
  if (lookup) {
    const index = lookup.segments.findIndex((s) => offset >= s.start && offset <= s.end);
    const segment = lookup.segments[index];
    if (!segment.name) {
      return null;
    }
    const scopes = model.scopesAt(filePath, source, offset);
    const resolved = model.resolve(scopes, lookup.segments.slice(0, index + 1));
    const builtin =
      index === 0 &&
      [...LOOP_VARIABLES, ...SCOPE_VARIABLES, ...GLOBAL_VARIABLES].find((v) => v.name === segment.name);
    const parts = resolved?.member
      ? describeMember(resolved.member)
      : resolved?.annotation
        ? describeAnnotation(resolved.annotation)
        : resolved?.data
          ? [`Given to this template by \`${resolved.data.source}\``]
      : builtin
        ? [builtin.detail]
        : [];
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
    const path = lookup.segments.slice(0, index + 1).map((s) => s.name).join('.');
    return {
      ...markdown([`**$${path}**`, ...parts].join('\n\n')),
      range: { start: document.positionAt(segment.start), end: document.positionAt(segment.end) },
    };
  }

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

/** For those who go looking.  Only ever shown here, never as a warning. */
function remarkOn({ segments }: Lookup, index: number): string | null {
  const names = segments.map((s) => s.name);
  if (names[index] === 'Up' && names.slice(0, 4).every((n) => n === 'Up') && names.length >= 4) {
    return "It's `$Up` all the way up.";
  }
  return names[index] === 'Top' && names[0] === 'Top' && names[1] === 'Top' ? "You're already at the top." : null;
}

function describeMember(member: PhpMember): string[] {
  const label = member.kind === 'method' ? `${member.name}()` : member.name;
  return [
    `\`${member.owner}::${label}\`${member.detail ? ` - \`${member.detail}\`` : ''}`,
    ...(member.doc ? [member.doc] : []),
  ];
}

function describeAnnotation({ type, doc }: VarAnnotation): string[] {
  return [`Declared with \`@var\`${type ? ` - \`${type}\`` : ''}`, ...(doc ? [doc] : [])];
}

function describeType({ classes, list }: Type): string {
  const names = classes.join(' | ');
  return list ? `list of ${names || 'unknown items'}` : names;
}

function markdown(value: string): Hover {
  return { contents: { kind: 'markdown', value } };
}
