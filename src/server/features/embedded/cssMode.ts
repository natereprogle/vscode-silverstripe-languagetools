/**
 * cssMode.ts
 *
 * CSS completion and hover backed by `vscode-css-languageservice`.
 */

import {
  getCSSLanguageService,
  type LanguageService as CssLanguageService,
} from 'vscode-css-languageservice';
import type {
  CompletionList,
  Hover,
  Position,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import type { EmbeddedService } from './modeService';

let lsCache: CssLanguageService | null = null;
function service(): CssLanguageService {
  if (!lsCache) {
    lsCache = getCSSLanguageService();
  }
  return lsCache;
}

export const cssMode: EmbeddedService = {
  id: 'css',
  doComplete(virtualDoc: TextDocument, position: Position): CompletionList | null {
    const ls = service();
    const parsed = ls.parseStylesheet(virtualDoc);
    return ls.doComplete(virtualDoc, position, parsed);
  },
  doHover(virtualDoc: TextDocument, position: Position): Hover | null {
    const ls = service();
    const parsed = ls.parseStylesheet(virtualDoc);
    return ls.doHover(virtualDoc, position, parsed);
  },
};
