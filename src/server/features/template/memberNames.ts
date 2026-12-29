/**
 * memberNames.ts — how PHP members and types are written in templates.
 */

import type { PhpMember } from '../indexer/phpParser';
import type { Type } from './templateModel';

/** The name to write in a template, or null for members not meant for one. */
export function templateName(member: PhpMember): string | null {
  if (!member.isPublic) {
    return null;
  }
  if (member.kind !== 'method') {
    return member.name;
  }
  if (/^(?:set|on(?:Before|After)|update|validate|write|delete|flush)(?=[A-Z]|$)/.test(member.name)) {
    return null;
  }
  return /^get[A-Z]/.test(member.name) && !needsArguments(member) ? member.name.slice(3) : member.name;
}

export function needsArguments(member: PhpMember): boolean {
  return member.params?.some((p) => p.required) ?? false;
}

export function shortName(fqcn: string): string {
  return fqcn.slice(fqcn.lastIndexOf('\\') + 1);
}

/** `Person`, `Varchar` for a database field, `Post[]` for a list; '' if unknown. */
export function typeLabel({ classes, list }: Type): string {
  const names = classes.map((c) =>
    c.startsWith('SilverStripe\\ORM\\FieldType\\') ? shortName(c).replace(/^DB(?=[A-Z])/, '') : shortName(c)
  );
  const label = [...new Set(names)].join(' | ');
  return label && list ? (names.length > 1 ? `(${label})[]` : `${label}[]`) : label;
}
