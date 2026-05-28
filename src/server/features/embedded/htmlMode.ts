/**
 * htmlMode.ts
 *
 * HTML completion and hover backed by `vscode-html-languageservice` — the
 * very same library VS Code uses internally for `*.html` files.
 */

import {
  getLanguageService,
  type LanguageService as HtmlLanguageService,
} from 'vscode-html-languageservice';
import type {
  CompletionList,
  Hover,
  Position,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import type { EmbeddedService } from './modeService';

let lsCache: HtmlLanguageService | null = null;
function service(): HtmlLanguageService {
  if (!lsCache) {
    lsCache = getLanguageService();
  }
  return lsCache;
}

export const htmlMode: EmbeddedService = {
  id: 'html',
  doComplete(virtualDoc: TextDocument, position: Position): CompletionList | null {
    const ls = service();
    const parsed = ls.parseHTMLDocument(virtualDoc);
    return ls.doComplete(virtualDoc, position, parsed);
  },
  doHover(virtualDoc: TextDocument, position: Position): Hover | null {
    const ls = service();
    const parsed = ls.parseHTMLDocument(virtualDoc);
    return ls.doHover(virtualDoc, position, parsed);
  },
};
