/**
 * templateIndex.ts
 *
 * Every `.ss` file in the project and its installed SilverStripe packages,
 * plus which templates include which.  The include graph is what lets an
 * include, which has no class of its own, inherit the scope of its callers.
 */

import * as path from 'path';

import { scanTags } from '../../util/ssTags';

export interface TemplateFile {
  filePath: string;
  /** Directory containing the template, up to and including `templates/`. */
  root: string;
  /**
   * Name used to refer to it: the path below `templates/` without `.ss` or the
   * `Includes/` / `Layout/` folder, e.g. `App/Card`.
   */
  name: string;
  type: 'Includes' | 'Layout' | 'main';
  text: string;
}

export interface IncludeSite {
  template: TemplateFile;
  offset: number;
}

const INCLUDE_ARG_RE = /^\s+([\w\\/]+)/;

export class TemplateIndex {
  private readonly files = new Map<string, TemplateFile>();
  /** Included name → where it is included.  Built on first use. */
  private sites: Map<string, IncludeSite[]> | null = null;

  get size(): number {
    return this.files.size;
  }

  set(filePath: string, text: string): void {
    const template = describeTemplate(filePath, text);
    if (template) {
      this.files.set(filePath, template);
      this.sites = null;
    }
  }

  delete(filePath: string): void {
    this.files.delete(filePath);
    this.sites = null;
  }

  get(filePath: string): TemplateFile | undefined {
    return this.files.get(filePath);
  }

  all(): IterableIterator<TemplateFile> {
    return this.files.values();
  }

  /** Files `<% include name %>` can load, most likely first. */
  findIncludes(name: string): TemplateFile[] {
    const wanted = normaliseName(name);
    const found = [...this.files.values()].filter(
      (t) => t.name === wanted && t.type !== 'Layout'
    );
    return found.sort((a, b) => Number(b.type === 'Includes') - Number(a.type === 'Includes'));
  }

  /**
   * Whether PHP can render `name`.  Unlike an include, it has to be the whole
   * path.  A layout alone is not enough, but a list may name one next to the
   * page it goes in.
   */
  canRender(name: string, isList: boolean): boolean {
    return [...this.files.values()].some(
      (t) => renderName(t) === name || (isList && t.type === 'Layout' && t.name === name)
    );
  }

  /** What `renderWith(name)` shows: the template, then the layout inside it. */
  findRendered(name: string): TemplateFile[] {
    const files = [...this.files.values()];
    return [
      ...files.filter((t) => renderName(t) === name),
      ...files.filter((t) => t.type === 'Layout' && t.name === name),
    ];
  }

  includeSites(name: string): IncludeSite[] {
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

export function describeTemplate(filePath: string, text = ''): TemplateFile | undefined {
  const parts = filePath.split(path.sep);
  const rootIndex = parts.lastIndexOf('templates');
  if (rootIndex === -1 || !filePath.endsWith('.ss')) {
    return undefined;
  }
  const below = parts.slice(rootIndex + 1);
  below[below.length - 1] = below[below.length - 1].slice(0, -'.ss'.length);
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

/** The name PHP renders it by: its path below `templates/`, e.g. `Includes/Card`. */
export function renderName({ root, filePath }: Pick<TemplateFile, 'root' | 'filePath'>): string {
  return path.relative(root, filePath).split(path.sep).join('/').slice(0, -'.ss'.length);
}

export function normaliseName(name: string): string {
  return name.replace(/\\/g, '/').replace(/(^|\/)Includes\//, '$1');
}
