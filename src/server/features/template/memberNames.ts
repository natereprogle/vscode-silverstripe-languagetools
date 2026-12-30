/**
 * memberNames.ts — how PHP members and types are written in templates.
 */

import type { PhpMember } from '../indexer/phpParser';
import type { Type } from './templateModel';

/**
 * The name to write in a template, or null for members not meant for one.
 *
 * @param {PhpMember} member - A member of a PHP class.
 * @returns {string | null} The name without `$`, or null.
 */
export function templateName(member: PhpMember): string | null {
  if (!member.isPublic) {
    return null;
  }
  if (member.kind !== 'method') {
    return member.name;
  }
  // These change data or are hooks, such as `setTitle()` and `onBeforeWrite()`.
  if (/^(?:set|on(?:Before|After)|update|validate|write|delete|flush)(?=[A-Z]|$)/.test(member.name)) {
    return null;
  }
  // `getTitle()` is written `$Title`.  With required arguments it needs its full name:
  // `$getItem(3)`.
  return /^get[A-Z]/.test(member.name) && !needsArguments(member) ? member.name.slice(3) : member.name;
}

/**
 * Whether a method can't be called without arguments.
 *
 * @param {PhpMember} member - A member of a PHP class.
 * @returns {boolean} True when at least one parameter is required.
 */
export function needsArguments(member: PhpMember): boolean {
  return member.params?.some((p) => p.required) ?? false;
}

/**
 * The last part of a class name: `App\Model\Person` is `Person`.
 *
 * @param {string} fqcn - Full class name.
 * @returns {string} The name without its namespace.
 */
export function shortName(fqcn: string): string {
  return fqcn.slice(fqcn.lastIndexOf('\\') + 1);
}

/**
 * `Person`, `Varchar` for a database field, `Post[]` for a list; '' if unknown.
 *
 * @param {Type} type - The type to describe.
 * @returns {string} The label.
 */
export function typeLabel({ classes, list }: Type): string {
  // `DBVarchar` is shown as `Varchar`, which is how `$db` names it.
  const names = classes.map((c) =>
    c.startsWith('SilverStripe\\ORM\\FieldType\\') ? shortName(c).replace(/^DB(?=[A-Z])/, '') : shortName(c)
  );
  // Classes with the same short name are shown once.
  const label = [...new Set(names)].join(' | ');
  // Several classes need parentheses in a list: `(Post | Page)[]`.
  return label && list ? (names.length > 1 ? `(${label})[]` : `${label}[]`) : label;
}
