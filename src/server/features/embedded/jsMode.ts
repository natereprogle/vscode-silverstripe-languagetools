/**
 * jsMode.ts
 *
 * Lightweight JavaScript completion + hover for `<script>` regions.
 *
 * A full TypeScript-language-service integration (à la VS Code's
 * html-language-features) would bundle the entire `typescript` package
 * (~10 MB) and require a virtual project setup.  For this extension we
 * provide token-level keyword/built-in completion only — enough to make
 * `<script>` regions feel alive without paying the bundle / startup cost.
 *
 * To upgrade to a full TS language service later: replace this file with
 * one that constructs `ts.createLanguageService(...)` against a virtual
 * file system seeded with `buildVirtualDocumentContent(source, 'javascript')`.
 * The {@link EmbeddedService} contract is intentionally narrow so the swap
 * is a single import change.
 */

import {
  CompletionItemKind,
  type CompletionItem,
  type CompletionList,
  type Hover,
  type Position,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import type { EmbeddedService } from './modeService';

const JS_KEYWORDS = [
  'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally',
  'for', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null',
  'of', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof',
  'undefined', 'var', 'void', 'while', 'with', 'yield',
];

const JS_BUILTINS = [
  'Array', 'Boolean', 'console', 'document', 'Error', 'JSON', 'Math', 'Number',
  'Object', 'Promise', 'RegExp', 'String', 'window', 'fetch', 'setTimeout',
  'setInterval', 'clearTimeout', 'clearInterval',
];

function buildKeywordItems(): CompletionItem[] {
  const items: CompletionItem[] = [];
  for (const kw of JS_KEYWORDS) {
    items.push({
      label: kw,
      kind: CompletionItemKind.Keyword,
      sortText: `0_${kw}`,
    });
  }
  for (const id of JS_BUILTINS) {
    items.push({
      label: id,
      kind: CompletionItemKind.Variable,
      sortText: `1_${id}`,
    });
  }
  return items;
}

const cachedItems = buildKeywordItems();

export const jsMode: EmbeddedService = {
  id: 'javascript',
  doComplete(_virtualDoc: TextDocument, _position: Position): CompletionList {
    return { isIncomplete: false, items: cachedItems };
  },
  doHover(_virtualDoc: TextDocument, _position: Position): Hover | null {
    return null;
  },
};
