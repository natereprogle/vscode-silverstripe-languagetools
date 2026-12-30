/**
 * builtins.ts
 *
 * Variables SilverStripe provides in every template, which do not appear on
 * any class the index can see (`TemplateGlobalProvider` and
 * `BasicIteratorSupport`).
 */

/** A variable that exists without being declared by any class of the project. */
export interface BuiltinVariable {
  /** As written in a template, without the `$`. */
  name: string;
  /** Short description for completion and hover. */
  detail: string;
  /** Class of the value, when it is an object. */
  type?: string;
}

/** Available at the top of every scope, whatever the current item is. */
export const GLOBAL_VARIABLES: readonly BuiltinVariable[] = [
  { name: 'CurrentMember', detail: 'The logged-in member, if any', type: 'SilverStripe\\Security\\Member' },
  { name: 'SiteConfig', detail: 'Site-wide settings', type: 'SilverStripe\\SiteConfig\\SiteConfig' },
  { name: 'CurrentPage', detail: 'The current controller' },
  { name: 'Now', detail: 'Current date and time', type: 'SilverStripe\\ORM\\FieldType\\DBDatetime' },
  { name: 'BaseHref', detail: 'Absolute base URL' },
  { name: 'baseURL', detail: 'Base URL' },
  { name: 'absoluteBaseURL', detail: 'Absolute base URL' },
  { name: 'LoginURL', detail: 'URL of the login form' },
  { name: 'LogoutURL', detail: 'URL that logs the member out' },
  { name: 'LostPasswordURL', detail: 'URL of the lost password form' },
  { name: 'HasPerm', detail: 'Whether the member has a permission: $HasPerm("ADMIN")' },
  { name: 'List', detail: 'All records of a class: $List("App\\\\Model\\\\Item")' },
  { name: 'SecurityID', detail: 'CSRF token' },
  { name: 'i18nLocale', detail: 'Current locale, e.g. en_US' },
  { name: 'i18nScriptDirection', detail: '"ltr" or "rtl"' },
  { name: 'isDev', detail: 'Running in dev mode' },
  { name: 'isTest', detail: 'Running in test mode' },
  { name: 'isLive', detail: 'Running in live mode' },
  { name: 'isAjax', detail: 'Current request is AJAX' },
  { name: 'ModulePath', detail: 'Path of an installed module' },
  { name: 'resourceURL', detail: 'URL of an exposed resource' },
  { name: 'resourcePath', detail: 'Path of an exposed resource' },
  { name: 'themedResourceURL', detail: 'URL of a resource in the active theme' },
];

/** Other names for the above, and globals from core modules; known but not offered. */
export const UNLISTED_GLOBALS = [
  'is_ajax', 'get_locale', 'getSecurityID', 'CurrentReadingMode', 'adminURL', 'Layout', 'ThemeDir', 'Iterator',
];

/** Scope navigation. */
export const SCOPE_VARIABLES: readonly BuiltinVariable[] = [
  { name: 'Me', detail: 'The current object' },
  { name: 'Up', detail: 'The parent scope' },
  { name: 'Top', detail: 'The outermost scope' },
];

/** Only meaningful inside `<% loop %>`. */
export const LOOP_VARIABLES: readonly BuiltinVariable[] = [
  { name: 'IsFirst', detail: 'First item in the loop' },
  { name: 'IsLast', detail: 'Last item in the loop' },
  { name: 'Pos', detail: 'Position, from 1' },
  { name: 'FromEnd', detail: 'Position counted from the end' },
  { name: 'TotalItems', detail: 'Number of items' },
  { name: 'Even', detail: 'Even position' },
  { name: 'Odd', detail: 'Odd position' },
  { name: 'EvenOdd', detail: '"even" or "odd"' },
  { name: 'FirstLast', detail: '"first", "last" or empty' },
  { name: 'Middle', detail: 'Neither first nor last' },
  { name: 'MiddleString', detail: '"middle" or empty' },
  { name: 'Modulus', detail: 'Position modulo a number: $Modulus(3)' },
  { name: 'MultipleOf', detail: 'Every nth item: $MultipleOf(3)' },
];

/** Methods that take one item out of a list. */
export const LIST_ITEM_METHODS = new Set(['First', 'Last']);

/** Untyped framework methods that are known to return lists of pages. */
export const PAGE_VARIABLES = new Set(['Children', 'AllChildren', 'Menu', 'getMenu', 'ChildrenOf']);
