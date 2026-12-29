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

const VIEW_ID = 'silverstripe.templateMap';

export interface MapItem {
  label: string;
  description?: string;
  tooltip?: string;
  icon: string;
  uri?: string;
  expanded?: boolean;
  children: () => MapItem[];
}

export function registerTemplateMap(context: vscode.ExtensionContext, client: LanguageClient): void {
  const changed = new vscode.EventEmitter<void>();
  let isStale = true;
  let roots: MapItem[] = [];

  const view = vscode.window.createTreeView<MapItem>(VIEW_ID, {
    showCollapseAll: true,
    treeDataProvider: {
      onDidChangeTreeData: changed.event,
      getTreeItem: toTreeItem,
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
  void vscode.commands.executeCommand('setContext', 'silverstripe.active', true);
}

export function buildMap(templates: readonly TemplateNode[]): MapItem[] {
  const byUri = new Map(templates.map((t) => [t.uri, t]));

  const template = (node: TemplateNode, above: readonly string[] = []): MapItem => {
    const path = [...above, node.uri];
    return {
      label: node.name.slice(node.name.lastIndexOf('/') + 1),
      description: [node.type === 'main' ? '' : node.type, node.name.includes('/') ? node.name : '']
        .filter(Boolean)
        .join(' - '),
      icon: node.type === 'Includes' ? 'symbol-file' : 'file-code',
      uri: node.uri,
      children: () => node.includes.flatMap(({ name, uris }) => include(name, uris, path)),
    };
  };

  const include = (name: string, uris: readonly string[], path: readonly string[]): MapItem[] => {
    if (uris.length === 0) {
      return [{ label: name, description: 'not found', icon: 'warning', children: none }];
    }
    return uris.map((uri) => {
      const node = byUri.get(uri);
      if (path.includes(uri)) {
        return { label: name, description: 'includes itself', icon: 'sync', uri, children: none };
      }
      return node ? template(node, path) : { label: name, description: 'from a module', icon: 'package', uri, children: none };
    });
  };

  const byClass = new Map<string, TemplateNode[]>();
  for (const node of templates) {
    for (const cls of node.renderedBy) {
      byClass.set(cls, [...(byClass.get(cls) ?? []), node]);
    }
  }
  // `Page` and `PageController` render the same templates, so they share a row.
  const rows = new Map<string, { classes: string[]; nodes: TemplateNode[] }>();
  for (const [cls, nodes] of byClass) {
    const key = nodes.map((n) => n.uri).join('\n');
    const row = rows.get(key) ?? { classes: [], nodes };
    row.classes.push(cls);
    rows.set(key, row);
  }

  const classes = [...rows.values()]
    .map(({ classes: names, nodes }): MapItem => ({
      label: names.map(shortName).join(', '),
      tooltip: names.join('\n'),
      icon: 'symbol-class',
      children: () => nodes.map((n) => template(n)),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const list = (nodes: readonly TemplateNode[]) => (): MapItem[] => nodes.map((n) => template(n));
  const includes = templates.filter((t) => t.type === 'Includes');
  const others = templates.filter((t) => t.type !== 'Includes' && t.renderedBy.length === 0 && !t.isUnused);
  const unused = templates.filter((t) => t.isUnused);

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

const none = (): MapItem[] => [];

function toTreeItem(item: MapItem): vscode.TreeItem {
  const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
  const isLeaf = item.children().length === 0;
  const row = new vscode.TreeItem(item.label, isLeaf ? None : item.expanded ? Expanded : Collapsed);
  row.description = item.description;
  row.iconPath = new vscode.ThemeIcon(item.icon);
  row.tooltip = item.tooltip;
  if (item.uri) {
    const uri = vscode.Uri.parse(item.uri);
    row.tooltip ??= vscode.workspace.asRelativePath(uri);
    row.command = { title: 'Open', command: 'vscode.open', arguments: [uri] };
  }
  return row;
}

function shortName(fqcn: string): string {
  return fqcn.slice(fqcn.lastIndexOf('\\') + 1);
}
