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

/** The configured folders for includes made from `filePath`, without repeats. */
export function configuredDirectories(
  filePath: string,
  { directories }: Pick<ExtractIncludeSettings, 'directories'>,
  folders: readonly string[]
): string[] {
  const parts = filePath.split(path.sep);
  const rootAt = parts.lastIndexOf('templates');
  const folder =
    [...folders].sort((a, b) => b.length - a.length).find((f) => filePath.startsWith(f + path.sep)) ??
    path.dirname(filePath);
  const inTemplates = rootAt !== -1;
  const values: Record<string, string> = {
    workspaceFolder: folder,
    currentDir: path.dirname(filePath),
    templateRoot: inTemplates ? parts.slice(0, rootAt + 1).join(path.sep) : path.dirname(filePath),
    // `templates/App/Model/Layout/Person.ss` → `App/Model`
    namespace: inTemplates
      ? parts.slice(rootAt + 1, -1).filter((p) => p !== 'Layout' && p !== 'Includes').join('/')
      : '',
  };
  const resolved = directories.map((d) =>
    path.resolve(folder, d.replace(/\$\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole))
  );
  return [...new Set(resolved)];
}

/** Folders that already hold includes, for choosing one that isn't configured. */
export function existingDirectories(templates: TemplateIndex): string[] {
  const found = [...templates.all()]
    .filter((t) => t.type === 'Includes' && !isVendor(t.filePath))
    .map((t) => path.dirname(t.filePath));
  return [...new Set(found)].sort();
}

/** `person card` → `PersonCard`, then the configured pattern around it. */
export function formatName(typed: string, { naming, namePattern }: ExtractIncludeSettings): string {
  const words = typed.trim().split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
  const capital = (w: string): string => w[0].toUpperCase() + w.slice(1);
  const pascal = words.map(capital).join('');
  const styled = {
    asTyped: typed.trim(),
    PascalCase: pascal,
    camelCase: pascal && pascal[0].toLowerCase() + pascal.slice(1),
    snake_case: words.map((w) => w.toLowerCase()).join('_'),
  }[naming];
  const name = namePattern.replace(/\$\{name\}/g, () => styled);
  if (!styled || !/^[A-Za-z_]\w*$/.test(name)) {
    throw new IncludeError(
      `"${name}" can't be the name of an include. SilverStripe allows letters, numbers and underscores, not starting with a number.`
    );
  }
  return name;
}

/** The name to use in `<% include %>` for a file, following SilverStripe's lookup. */
export function includeNameOf(filePath: string, separator: string): string {
  const parts = filePath.split(path.sep);
  const rootAt = parts.lastIndexOf('templates');
  const below = parts.slice(rootAt + 1, -1);
  if (rootAt === -1) {
    throw new IncludeError(`SilverStripe only finds includes below a "templates" folder, not in ${path.dirname(filePath)}.`);
  }
  if (below[below.length - 1] === 'Includes') {
    below.pop();
  }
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
 */
export function filesForInclude(name: string, directories: readonly string[]): string[] {
  const parts = name.replace(/\\/g, '/').split('/').filter((p) => p && p !== 'Includes');
  const files = directories.flatMap((directory) => {
    const at = directory.split(path.sep);
    const rootAt = at.lastIndexOf('templates');
    if (rootAt === -1 || parts.length === 0) {
      return [];
    }
    const folder = at[at.length - 1] === 'Includes' ? ['Includes'] : [];
    return [...at.slice(0, rootAt + 1), ...parts.slice(0, -1), ...folder, `${parts[parts.length - 1]}.ss`].join(path.sep);
  });
  return [...new Set(files)];
}

/** The text above the markup in a new include. */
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
