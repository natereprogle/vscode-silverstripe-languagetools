/**
 * templateMap.ts
 *
 * The "SilverStripe Templates" view in the Explorer: classes, the templates
 * they render, and what those include.  The server supplies the facts and this
 * file arranges them.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';

import { IndexChangedNotification, TemplateMapRequest, type TemplateNode } from '../shared/protocol';
import { logError } from './logger';

/** The view's identifier in package.json. */
const VIEW_ID = 'silverstripe.templateMap';

/** A row of the tree, without anything from VS Code so that it is easy to test. */
export interface MapItem {
  label: string;
  description?: string;
  tooltip?: string;
  /** The name of one of VS Code's own icons. */
  icon: string;
  /** The file to open when the row is clicked. */
  uri?: string;
  /** Whether it starts opened. */
  expanded?: boolean;
  /** Worked out only when needed, because includes can go many levels deep. */
  children: () => MapItem[];
}

/**
 * Adds the view.  The map is requested when first shown and again after the indexes
 * change.
 *
 * @param {vscode.ExtensionContext} context - The extension's context, which removes the
 *   view on deactivation.
 * @param {LanguageClient} client - The client that talks to the server.
 * @returns {void} Nothing.
 */
export function registerTemplateMap(context: vscode.ExtensionContext, client: LanguageClient): void {
  const changed = new vscode.EventEmitter<void>();
  // The rows are kept until the server says that something changed.
  let isStale = true;
  let roots: MapItem[] = [];

  const view = vscode.window.createTreeView<MapItem>(VIEW_ID, {
    showCollapseAll: true,
    treeDataProvider: {
      onDidChangeTreeData: changed.event,
      getTreeItem: toTreeItem,
      /**
       * Called by VS Code to fill the view and to open a row.
       *
       * @param {MapItem | undefined} item - The row being opened, or undefined for the
       *   top level.
       * @returns {Promise<MapItem[]>} The rows below it. After a failure, those from
       *   before.
       */
      getChildren: async (item) => {
        if (item) {
          return item.children();
        }
        if (isStale) {
          try {
            roots = buildMap((await client.sendRequest(TemplateMapRequest)).templates);
            isStale = false;
          } catch (error) {
            logError('Could not load the template map.', error);
          }
        }
        return roots;
      },
    },
  });
  /**
   * Marks the rows as out of date and tells VS Code to ask for them again.
   *
   * @returns {void} Nothing.
   */
  const reload = (): void => {
    isStale = true;
    changed.fire();
  };
  context.subscriptions.push(
    changed,
    view,
    // VS Code only asks for the contents while the view is visible.
    client.onNotification(IndexChangedNotification, reload),
    vscode.commands.registerCommand('silverstripe.refreshTemplateMap', reload)
  );
  // Lets package.json show things only once the extension is running.
  void vscode.commands.executeCommand('setContext', 'silverstripe.active', true);
}

/**
 * Arranges the templates into groups: by class, includes, others, and possibly unused.
 *
 * @param {readonly TemplateNode[]} templates - What the server knows about each template.
 * @returns {MapItem[]} The groups, without those that would be empty.
 */
export function buildMap(templates: readonly TemplateNode[]): MapItem[] {
  const byUri = new Map(templates.map((t) => [t.uri, t]));

  /**
   * A row for a template, with what it includes below it.
   *
   * @param {TemplateNode} node - The template.
   * @param {readonly string[]} above - URIs of the templates this row is below.
   * @returns {MapItem} The row.
   */
  const template = (node: TemplateNode, above: readonly string[] = []): MapItem => {
    const path = [...above, node.uri];
    return {
      label: node.name.slice(node.name.lastIndexOf('/') + 1),
      // The type, and the full name when the label leaves part of it out.
      description: [node.type === 'main' ? '' : node.type, node.name.includes('/') ? node.name : '']
        .filter(Boolean)
        .join(' - '),
      icon: node.type === 'Includes' ? 'symbol-file' : 'file-code',
      uri: node.uri,
      /**
       * Rows for what this template includes.
       *
       * @returns {MapItem[]} One or more rows for each include.
       */
      children: () => node.includes.flatMap(({ name, uris }) => include(name, uris, path)),
    };
  };

  /**
   * `path` holds the templates above this one, to stop at an include that includes itself.
   *
   * @param {string} name - The include as written in the tag.
   * @param {readonly string[]} uris - The files it can stand for.
   * @param {readonly string[]} path - URIs of the templates above.
   * @returns {MapItem[]} One row for each file, or a warning when there is none.
   */
  const include = (name: string, uris: readonly string[], path: readonly string[]): MapItem[] => {
    if (uris.length === 0) {
      return [{ label: name, description: 'not found', icon: 'warning', children: none }];
    }
    return uris.map((uri) => {
      const node = byUri.get(uri);
      if (path.includes(uri)) {
        return { label: name, description: 'includes itself', icon: 'sync', uri, children: none };
      }
      // The map holds no templates from modules, so there is nothing to show below those.
      return node ? template(node, path) : { label: name, description: 'from a module', icon: 'package', uri, children: none };
    });
  };

  // Turn "template, rendered by" around into "class, renders".
  const byClass = new Map<string, TemplateNode[]>();
  for (const node of templates) {
    for (const cls of node.renderedBy) {
      byClass.set(cls, [...(byClass.get(cls) ?? []), node]);
    }
  }
  // `Page` and `PageController` render the same templates, so they share a row.
  const rows = new Map<string, { classes: string[]; nodes: TemplateNode[] }>();
  for (const [cls, nodes] of byClass) {
    // Classes with exactly the same templates get the same key.
    const key = nodes.map((n) => n.uri).join('\n');
    const row = rows.get(key) ?? { classes: [], nodes };
    row.classes.push(cls);
    rows.set(key, row);
  }

  // One row for each set of classes, by name.
  const classes = [...rows.values()]
    .map(({ classes: names, nodes }): MapItem => ({
      label: names.map(shortName).join(', '),
      tooltip: names.join('\n'),
      icon: 'symbol-class',
      /**
       * Rows for the templates these classes render.
       *
       * @returns {MapItem[]} One row for each template.
       */
      children: () => nodes.map((n) => template(n)),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  /**
   * Rows for templates, made when the group is opened.
   *
   * @param {readonly TemplateNode[]} nodes - The templates.
   * @returns {() => MapItem[]} A function that makes the rows.
   */
  const list = (nodes: readonly TemplateNode[]) => (): MapItem[] => nodes.map((n) => template(n));
  // A template can be in more than one group: an unused include is in two.
  const includes = templates.filter((t) => t.type === 'Includes');
  const others = templates.filter((t) => t.type !== 'Includes' && t.renderedBy.length === 0 && !t.isUnused);
  const unused = templates.filter((t) => t.isUnused);

  /**
   * A row at the top level, with the number of rows below it.
   *
   * @param {string} label - Its name.
   * @param {string} icon - Its icon.  Only the group with the class icon starts opened.
   * @param {number} count - How many rows it has.
   * @param {() => MapItem[]} children - Makes those rows.
   * @param {string} tooltip - An explanation, if it needs one.
   * @returns {MapItem[]} The group in a list, or an empty list when it would have no
   *   rows.
   */
  const group = (label: string, icon: string, count: number, children: () => MapItem[], tooltip?: string): MapItem[] =>
    count > 0 ? [{ label, description: String(count), icon, tooltip, expanded: icon === 'symbol-class', children }] : [];
  return [
    ...group('Classes', 'symbol-class', classes.length, () => classes),
    ...group('Includes', 'symbol-file', includes.length, list(includes)),
    ...group('Other templates', 'file-code', others.length, list(others)),
    ...group(
      'Possibly unused',
      'question',
      unused.length,
      list(unused),
      'No class or template was found that uses these. Names built while the site runs can\'t be seen, so check before deleting any.'
    ),
  ];
}

/**
 * For rows that have nothing below them.
 *
 * @returns {MapItem[]} An empty list.
 */
const none = (): MapItem[] => [];

/**
 * Turns a row into the object VS Code draws.
 *
 * @param {MapItem} item - The row.
 * @returns {vscode.TreeItem} The object, which opens the row's file when clicked.
 */
function toTreeItem(item: MapItem): vscode.TreeItem {
  const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
  // Without rows below it, there should be no arrow.
  const isLeaf = item.children().length === 0;
  const row = new vscode.TreeItem(item.label, isLeaf ? None : item.expanded ? Expanded : Collapsed);
  row.description = item.description;
  row.iconPath = new vscode.ThemeIcon(item.icon);
  row.tooltip = item.tooltip;
  // A row with a file shows its path, unless it has a tooltip of its own.
  if (item.uri) {
    const uri = vscode.Uri.parse(item.uri);
    row.tooltip ??= vscode.workspace.asRelativePath(uri);
    row.command = { title: 'Open', command: 'vscode.open', arguments: [uri] };
  }
  return row;
}

/**
 * A class name without its namespace.
 *
 * @param {string} fqcn - The full class name.
 * @returns {string} The part after the last backslash.
 */
function shortName(fqcn: string): string {
  return fqcn.slice(fqcn.lastIndexOf('\\') + 1);
}
