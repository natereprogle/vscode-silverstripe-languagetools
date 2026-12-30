/**
 * templateIndex.ts
 *
 * Every `.ss` file in the project and its installed SilverStripe packages,
 * plus which templates include which.  The include graph is what lets an
 * include, which has no class of its own, inherit the scope of its callers.
 */

import * as path from 'path';

import { scanTags } from '../../util/ssTags';

/** A template on disk, and how others refer to it. */
export interface TemplateFile {
  filePath: string;
  /** Directory containing the template, up to and including `templates/`. */
  root: string;
  /**
   * Name used to refer to it: the path below `templates/` without `.ss` or the
   * `Includes/` / `Layout/` folder, e.g. `App/Card`.
   */
  name: string;
  /** Which folder it is in; `main` when neither `Includes/` nor `Layout/`. */
  type: 'Includes' | 'Layout' | 'main';
  /** Contents of the file. */
  text: string;
}

/** An `<% include %>` tag: the template it is in, and where. */
export interface IncludeSite {
  template: TemplateFile;
  /** Where the tag starts in the template's text. */
  offset: number;
}

/** The template named by an include tag's arguments.  Group 1 is its name. */
const INCLUDE_ARG_RE = /^\s+([\w\\/]+)/;

/** Every known template by path, and who includes whom. */
export class TemplateIndex {
  /** Absolute path → template. */
  private readonly files = new Map<string, TemplateFile>();
  /** Included name → where it is included.  Built on first use. */
  private sites: Map<string, IncludeSite[]> | null = null;

  /**
   * How many templates are indexed.
   *
   * @returns {number} The number of templates.
   */
  get size(): number {
    return this.files.size;
  }

  /**
   * Add a template, or replace its text.  A file that isn't a template is ignored.
   *
   * @param {string} filePath - Absolute path of the file.
   * @param {string} text - Contents of the file.
   * @returns {void} Nothing.  The index is updated in place.
   */
  set(filePath: string, text: string): void {
    const template = describeTemplate(filePath, text);
    if (template) {
      this.files.set(filePath, template);
      this.sites = null;
    }
  }

  /**
   * Forget a template.
   *
   * @param {string} filePath - Absolute path of the file.  May be one that was never
   *   indexed.
   * @returns {void} Nothing.  The index is updated in place.
   */
  delete(filePath: string): void {
    this.files.delete(filePath);
    this.sites = null;
  }

  /**
   * A template by its path.
   *
   * @param {string} filePath - Absolute path of the file.
   * @returns {TemplateFile | undefined} The template, or undefined when it is not
   *   indexed.
   */
  get(filePath: string): TemplateFile | undefined {
    return this.files.get(filePath);
  }

  /**
   * Every indexed template.
   *
   * @returns {IterableIterator<TemplateFile>} An iterator that can be used once.
   */
  all(): IterableIterator<TemplateFile> {
    return this.files.values();
  }

  /**
   * Files `<% include name %>` can load, most likely first.
   *
   * @param {string} name - Name as written in the tag, with either kind of slash.
   * @returns {TemplateFile[]} The matching templates; empty when the include can't be
   *   found.
   */
  findIncludes(name: string): TemplateFile[] {
    const wanted = normaliseName(name);
    const found = [...this.files.values()].filter(
      (t) => t.name === wanted && t.type !== 'Layout'
    );
    // Those in an `Includes/` folder come before main templates.
    return found.sort((a, b) => Number(b.type === 'Includes') - Number(a.type === 'Includes'));
  }

  /**
   * Whether PHP can render `name`.  Unlike an include, it has to be the whole path.  A
   * layout alone is not enough, but a list may name one next to the page it goes in.
   *
   * @param {string} name - Name as given to `renderWith()`, with `/` between its parts.
   * @param {boolean} isList - Whether it was given in a list of names.
   * @returns {boolean} True when a template by that name exists.
   */
  canRender(name: string, isList: boolean): boolean {
    return [...this.files.values()].some(
      (t) => renderName(t) === name || (isList && t.type === 'Layout' && t.name === name)
    );
  }

  /**
   * What `renderWith(name)` shows: the template, then the layout inside it.
   *
   * @param {string} name - Name as given to `renderWith()`, with `/` between its parts.
   * @returns {TemplateFile[]} The matching files; empty when there are none.
   */
  findRendered(name: string): TemplateFile[] {
    const files = [...this.files.values()];
    return [
      ...files.filter((t) => renderName(t) === name),
      ...files.filter((t) => t.type === 'Layout' && t.name === name),
    ];
  }

  /**
   * Where a template is included.
   *
   * @param {string} name - Its name as {@link normaliseName} gives it.
   * @returns {IncludeSite[]} Every `<% include %>` tag that names it; empty when there
   *   are none.
   */
  includeSites(name: string): IncludeSite[] {
    // Read every template once and group its include tags by the name they use.
    if (!this.sites) {
      this.sites = new Map();
      for (const template of this.files.values()) {
        for (const tag of scanTags(template.text)) {
          const included = tag.keyword === 'include' && INCLUDE_ARG_RE.exec(tag.args)?.[1];
          if (included) {
            const key = normaliseName(included);
            this.sites.set(key, [...(this.sites.get(key) ?? []), { template, offset: tag.start }]);
          }
        }
      }
    }
    return this.sites.get(name) ?? [];
  }
}

/**
 * Works out name and type from the path alone.
 *
 * @param {string} filePath - Absolute path of the file, which need not exist.
 * @param {string} text - Contents of the file, to go into the result.
 * @returns {TemplateFile | undefined} The template, or undefined when the path is not
 *   that of a template.
 */
export function describeTemplate(filePath: string, text = ''): TemplateFile | undefined {
  const parts = filePath.split(path.sep);
  // The last `templates` folder counts, as a folder above the site may be called that too.
  const rootIndex = parts.lastIndexOf('templates');
  if (rootIndex === -1 || !filePath.endsWith('.ss')) {
    return undefined;
  }
  // The parts of the name, without the `.ss` of the last one.
  const below = parts.slice(rootIndex + 1);
  below[below.length - 1] = below[below.length - 1].slice(0, -'.ss'.length);
  // `Includes` and `Layout` say what kind it is and are not part of the name, so they are
  // taken out: `App/Includes/Card.ss` becomes `App/Card`.
  const typeIndex = below.findIndex((p) => p === 'Includes' || p === 'Layout');
  const type = typeIndex === -1 ? 'main' : (below.splice(typeIndex, 1)[0] as 'Includes' | 'Layout');
  return {
    filePath,
    root: parts.slice(0, rootIndex + 1).join(path.sep),
    name: below.join('/'),
    type,
    text,
  };
}

/**
 * The name PHP renders it by: its path below `templates/`, e.g. `Includes/Card`.
 *
 * @param {Pick<TemplateFile, 'root' | 'filePath'>} template - The template, of which only
 *   the location is used.
 * @returns {string} The path with `/` between its parts and without `.ss`.
 */
export function renderName({ root, filePath }: Pick<TemplateFile, 'root' | 'filePath'>): string {
  return path.relative(root, filePath).split(path.sep).join('/').slice(0, -'.ss'.length);
}

/**
 * Reduces the ways to write a template's name to one: `App\Includes\Card` and `App/Card`
 * are the same include.
 *
 * @param {string} name - Name as written in a template or in PHP.
 * @returns {string} The name with `/` between its parts and without its `Includes/`
 *   folder.
 */
export function normaliseName(name: string): string {
  return name.replace(/\\/g, '/').replace(/(^|\/)Includes\//, '$1');
}
