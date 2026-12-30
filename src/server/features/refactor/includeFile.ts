/**
 * includeFile.ts
 *
 * Where a new include goes and what it is called, for both "Extract to
 * include" and "Create the missing include".
 *
 * Projects keep includes in different places, so every folder comes from
 * `silverstripe.extractInclude.directories`.  The one fixed rule is
 * SilverStripe's: `<% include NS/Card %>` finds `templates/NS/Includes/Card.ss`
 * or `templates/NS/Card.ss`, and nothing else.
 */

import * as path from 'path';

import type { ExtractIncludeSettings } from '../../settings';
import { isVendor } from '../indexer/usageIndex';
import type { TemplateIndex } from '../indexer/templateIndex';

/** A reason the user can act on, shown as it is. */
export class IncludeError extends Error {}

/**
 * The configured folders for includes made from `filePath`, without repeats.
 *
 * @param {string} filePath - Absolute path of the template.
 * @param {Pick<ExtractIncludeSettings, 'directories'>} settings - Folders with
 *   placeholders such as `${templateRoot}`.
 * @param {readonly string[]} folders - Absolute paths of the workspace folders.
 * @returns {string[]} Absolute paths, in the order of the setting.  They need not exist.
 */
export function configuredDirectories(
  filePath: string,
  { directories }: Pick<ExtractIncludeSettings, 'directories'>,
  folders: readonly string[]
): string[] {
  const parts = filePath.split(path.sep);
  const rootAt = parts.lastIndexOf('templates');
  // The workspace folder the file is in.  With nested folders, the longest path is the
  // innermost.
  const folder =
    [...folders].sort((a, b) => b.length - a.length).find((f) => filePath.startsWith(f + path.sep)) ??
    path.dirname(filePath);
  const inTemplates = rootAt !== -1;
  // What each placeholder stands for.
  const values: Record<string, string> = {
    workspaceFolder: folder,
    currentDir: path.dirname(filePath),
    templateRoot: inTemplates ? parts.slice(0, rootAt + 1).join(path.sep) : path.dirname(filePath),
    // `templates/App/Model/Layout/Person.ss` → `App/Model`
    namespace: inTemplates
      ? parts.slice(rootAt + 1, -1).filter((p) => p !== 'Layout' && p !== 'Includes').join('/')
      : '',
  };
  // Fill in the placeholders.  Unknown ones stay, so that the mistake is visible.
  const resolved = directories.map((d) =>
    path.resolve(folder, d.replace(/\$\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole))
  );
  return [...new Set(resolved)];
}

/**
 * Folders that already hold includes, for choosing one that isn't configured.
 *
 * @param {TemplateIndex} templates - The project's templates.
 * @returns {string[]} Absolute paths, sorted and without repeats.  Those in `vendor` are
 *   left out.
 */
export function existingDirectories(templates: TemplateIndex): string[] {
  const found = [...templates.all()]
    .filter((t) => t.type === 'Includes' && !isVendor(t.filePath))
    .map((t) => path.dirname(t.filePath));
  return [...new Set(found)].sort();
}

/**
 * `person card` → `PersonCard`, then the configured pattern around it.
 *
 * @param {string} typed - The name as the user typed it.
 * @param {ExtractIncludeSettings} settings - The project's naming style and pattern.
 * @returns {string} The name, without a folder or `.ss`.
 * @throws {IncludeError} When SilverStripe would not accept the name.
 */
export function formatName(typed: string, { naming, namePattern }: ExtractIncludeSettings): string {
  // Split at anything but letters and digits, and where a capital follows: `personCard`.
  const words = typed.trim().split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
  /**
   * Capitalises the first letter of a word.
   *
   * @param {string} w - The word, which is not empty.
   * @returns {string} The word with a capital.
   */
  const capital = (w: string): string => w[0].toUpperCase() + w.slice(1);
  const pascal = words.map(capital).join('');
  // Write the words in the chosen style.
  const styled = {
    asTyped: typed.trim(),
    PascalCase: pascal,
    camelCase: pascal && pascal[0].toLowerCase() + pascal.slice(1),
    snake_case: words.map((w) => w.toLowerCase()).join('_'),
  }[naming];
  // A function, because `$` has a special meaning in a replacement string.
  const name = namePattern.replace(/\$\{name\}/g, () => styled);
  if (!styled || !/^[A-Za-z_]\w*$/.test(name)) {
    throw new IncludeError(
      `"${name}" can't be the name of an include. SilverStripe allows letters, numbers and underscores, not starting with a number.`
    );
  }
  return name;
}

/**
 * The name to use in `<% include %>` for a file, following SilverStripe's lookup.
 *
 * @param {string} filePath - Absolute path of the include.
 * @param {string} separator - What to put between the parts, `/` or `\`.
 * @returns {string} The name, e.g. `App/Card` for `templates/App/Includes/Card.ss`.
 * @throws {IncludeError} When SilverStripe would not find a file in that folder.
 */
export function includeNameOf(filePath: string, separator: string): string {
  const parts = filePath.split(path.sep);
  const rootAt = parts.lastIndexOf('templates');
  const below = parts.slice(rootAt + 1, -1);
  if (rootAt === -1) {
    throw new IncludeError(`SilverStripe only finds includes below a "templates" folder, not in ${path.dirname(filePath)}.`);
  }
  // The last `Includes` folder is not part of the name.
  if (below[below.length - 1] === 'Includes') {
    below.pop();
  }
  // Anywhere else, `Includes` and `Layout` are not looked in, nor are folders with a
  // space or hyphen.
  const bad = below.find((p) => p === 'Includes' || p === 'Layout' || !/^\w+$/.test(p));
  if (bad) {
    throw new IncludeError(`SilverStripe can't find includes in ${path.dirname(filePath)}, because of the "${bad}" folder.`);
  }
  return [...below, path.basename(filePath, '.ss')].join(separator);
}

/**
 * Files that `<% include name %>` would find, one for each configured
 * `templates` folder.  The configured folder also decides whether they go in
 * an `Includes` folder.
 *
 * @param {string} name - The name as written in the include tag.
 * @param {readonly string[]} directories - Absolute paths from {@link
 *   configuredDirectories}.
 * @returns {string[]} Absolute paths, without repeats.  Folders outside `templates` give
 *   none.
 */
export function filesForInclude(name: string, directories: readonly string[]): string[] {
  // `App\Includes\Card` and `App/Card` are the same include.
  const parts = name.replace(/\\/g, '/').split('/').filter((p) => p && p !== 'Includes');
  const files = directories.flatMap((directory) => {
    const at = directory.split(path.sep);
    const rootAt = at.lastIndexOf('templates');
    if (rootAt === -1 || parts.length === 0) {
      return [];
    }
    // Keep `templates`, then put the namespace from the name below it.
    const folder = at[at.length - 1] === 'Includes' ? ['Includes'] : [];
    return [...at.slice(0, rootAt + 1), ...parts.slice(0, -1), ...folder, `${parts[parts.length - 1]}.ss`].join(path.sep);
  });
  return [...new Set(files)];
}

/**
 * The text above the markup in a new include.
 *
 * The configured header comes first, then a comment with the arguments if the project
 * wants them documented.
 *
 * @param {readonly { name: string; type: string }[]} args - The arguments of the include,
 *   with a type or an empty string.
 * @param {Pick<ExtractIncludeSettings, 'header' | 'documentArguments'>} settings - The
 *   project's header and whether to document arguments.
 * @param {string} eol - The line break to use.
 * @returns {string} The text, ending in a line break, or an empty string.
 */
export function fileHeader(
  args: readonly { name: string; type: string }[],
  { header, documentArguments }: Pick<ExtractIncludeSettings, 'header' | 'documentArguments'>,
  eol: string
): string {
  const lines = header ? header.replace(/\s+$/, '').split(/\r?\n/) : [];
  if (documentArguments && args.length > 0) {
    lines.push('<%--', ...args.map((a) => `  @var ${a.type ? `${a.type} ` : ''}$${a.name}`), '--%>');
  }
  return lines.map((l) => l + eol).join('');
}
