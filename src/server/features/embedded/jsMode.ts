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

/** Words of the language itself. */
const JS_KEYWORDS = [
  'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally',
  'for', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null',
  'of', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof',
  'undefined', 'var', 'void', 'while', 'with', 'yield',
];

/** Common globals of the language and the browser. */
const JS_BUILTINS = [
  'Array', 'Boolean', 'console', 'document', 'Error', 'JSON', 'Math', 'Number',
  'Object', 'Promise', 'RegExp', 'String', 'window', 'fetch', 'setTimeout',
  'setInterval', 'clearTimeout', 'clearInterval',
];

/**
 * Turns both lists into completion items.
 *
 * @returns {CompletionItem[]} Keywords and globals.
 */
function buildKeywordItems(): CompletionItem[] {
  const items: CompletionItem[] = [];
  // The number at the start of `sortText` lists keywords before globals.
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

/** The list never changes, so it is built once. */
const cachedItems = buildKeywordItems();

/** The fallback for `<script>`: a fixed list, and no hover. */
export const jsMode: EmbeddedService = {
  id: 'javascript',
  /**
   * Offers the same words everywhere; the editor filters them by what is typed.
   *
   * @param {TextDocument} _virtualDoc - Not used.
   * @param {Position} _position - Not used.
   * @returns {CompletionList} Every keyword and global.
   */
  doComplete(_virtualDoc: TextDocument, _position: Position): CompletionList {
    return { isIncomplete: false, items: cachedItems };
  },
  /**
   * There is nothing to say about JavaScript without understanding it.
   *
   * @param {TextDocument} _virtualDoc - Not used.
   * @param {Position} _position - Not used.
   * @returns {Hover | null} Always null.
   */
  doHover(_virtualDoc: TextDocument, _position: Position): Hover | null {
    return null;
  },
};
