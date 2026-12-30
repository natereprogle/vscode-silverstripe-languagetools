/**
 * phpTemplates.ts
 *
 * Completion and Go to Definition for template names in PHP, as in
 * `renderWith('App/Card')`.  Everything else in PHP is left to PHP extensions.
 */

import {
  CompletionItemKind,
  type CompletionList,
  type Location,
  type Position,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { RENDER_CALL, renderCalls } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import { renderName } from '../indexer/templateIndex';
import { isVendor } from '../indexer/usageIndex';
import { startOf } from './references';

/**
 * From the call to the cursor, inside a string that is its first argument or an
 * item of the list there.  The text after the cursor may not be valid yet, so
 * only what is before it is looked at.
 */
const TYPING_RE = new RegExp(
  `(?:${RENDER_CALL})\\s*(\\[|array\\s*\\()?(?:\\s*(?:'[^'\\n]*'|"[^"\\n]*"|[\\w\\\\:$]+)\\s*,)*\\s*(['"])([\\w\\\\/-]*)$`
);
const MAX_CALL_LENGTH = 2000;

export function completeTemplateName(
  document: TextDocument,
  position: Position,
  { templates }: Pick<Project, 'templates'>
): CompletionList | null {
  const source = document.getText();
  const offset = document.offsetAt(position);
  const before = source.slice(Math.max(0, offset - MAX_CALL_LENGTH), offset);
  const typing = TYPING_RE.exec(before);
  const line = before.slice(before.lastIndexOf('\n') + 1);
  if (!typing || /^\s*(?:\/\/|\*|\/\*|#)/.test(line)) {
    return null;
  }
  const [, list, , typed] = typing;
  // Without a list, a comma means this is a later argument.
  if (!list && !/\(\s*['"][\w\\/-]*$/.test(typing[0])) {
    return null;
  }

  const after = /^[\w\\/-]*/.exec(source.slice(offset))![0];
  const range = { start: document.positionAt(offset - typed.length), end: document.positionAt(offset + after.length) };
  const separator = /\\+/.exec(typed)?.[0] ?? '/';
  const names = new Map<string, { detail: string; isOwn: boolean }>();
  for (const template of templates.all()) {
    const isLayout = template.type === 'Layout';
    if (isLayout && !list) {
      continue; // It would need the page around it.
    }
    const name = isLayout ? template.name : renderName(template);
    const known = names.get(name);
    names.set(name, {
      detail: known && known.detail !== template.type ? 'main and Layout' : template.type,
      isOwn: known?.isOwn || !isVendor(template.filePath),
    });
  }
  return {
    isIncomplete: false,
    items: [...names].map(([name, { detail, isOwn }]) => {
      const written = name.split('/').join(separator);
      return {
        label: name,
        kind: CompletionItemKind.File,
        detail: detail === 'main' ? 'Template' : `Template (${detail})`,
        sortText: `${isOwn ? 0 : 1}${name}`,
        filterText: written,
        textEdit: { range, newText: written },
      };
    }),
  };
}

/** The files behind the template name under the cursor. */
export function findRenderedTemplates(
  source: string,
  offset: number,
  { templates }: Pick<Project, 'templates'>
): Location[] {
  const name = renderCalls(source)
    .flatMap((c) => c.names)
    .find((n) => offset >= n.start && offset <= n.end)?.name;
  return name ? templates.findRendered(name).map((t) => startOf(t.filePath)) : [];
}
