/**
 * templateMap.ts
 *
 * What the Template Map view shows: every template in the project, the classes
 * that render it, and what it includes.  The client turns this into a tree.
 */

import { URI } from 'vscode-uri';

import type { TemplateMapResult, TemplateNode } from '../../../shared/protocol';
import { scanTags } from '../../util/ssTags';
import type { Project } from '../indexer/project';
import { normaliseName, type TemplateFile } from '../indexer/templateIndex';
import { isVendor } from '../indexer/usageIndex';

/**
 * Describes every template of the project itself, not those of modules.
 *
 * @param {Pick<Project, 'model' | 'templates' | 'knowsPhp' | 'php'>} project - The
 *   project's indexes.
 * @returns {TemplateMapResult} The templates, sorted by name.
 */
export function getTemplateMap({
  model,
  templates,
  knowsPhp,
  php,
}: Pick<Project, 'model' | 'templates' | 'knowsPhp' | 'php'>): TemplateMapResult {
  const all = [...templates.all()];
  const own = all.filter((t) => !isVendor(t.filePath));
  // Templates of modules, to recognise the ones that the project replaces.
  const vendorNames = new Set(all.filter((t) => isVendor(t.filePath)).map((t) => `${t.type}:${t.name}`));

  /**
   * Describes one template: who renders it, what it includes, and whether anything uses
   * it.
   *
   * @param {TemplateFile} template - The template.
   * @returns {TemplateNode} What the client needs to show it.
   */
  const describe = (template: TemplateFile): TemplateNode => {
    const { filePath, name, type, text } = template;
    const renderedBy = model.renderersOf(filePath, text);
    // The names in its `<% include %>` tags.
    const included = scanTags(text).flatMap((tag) => {
      const m = tag.keyword === 'include' ? /^\s+([\w\\/]+)/.exec(tag.args) : null;
      return m ? normaliseName(m[1]) : [];
    });
    return {
      uri: URI.file(filePath).toString(),
      name,
      type,
      renderedBy,
      includes: [...new Set(included)].map((include) => ({
        name: include,
        uris: templates.findIncludes(include).map((t) => URI.file(t.filePath).toString()),
      })),
      // One that replaces a module's template is used by that module.
      isUnused:
        knowsPhp &&
        renderedBy.length === 0 &&
        !php.mentionsTemplate(name) &&
        !vendorNames.has(`${type}:${name}`) &&
        (type === 'Layout' || templates.includeSites(name).every((s) => s.template.filePath === filePath)),
    };
  };
  return { templates: own.map(describe).sort((a, b) => a.name.localeCompare(b.name)) };
}
