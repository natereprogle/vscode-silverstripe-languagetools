/**
 * jsMode.ts
 *
 * JavaScript keywords and common globals for `<script>` regions.
 *
 * In VS Code, `src/client/embeddedScript.ts` asks the built-in JavaScript
 * support first and this is only the fallback.  Other editors get just this.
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
