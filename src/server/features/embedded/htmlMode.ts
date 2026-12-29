/**
 * htmlMode.ts
 *
 * HTML parsing and editor features backed by `vscode-html-languageservice` — the
 * very same library VS Code uses internally for `*.html` files.
 */

import {
  getLanguageService,
  type HTMLDocument,
  type LanguageService as HtmlLanguageService,
} from 'vscode-html-languageservice';
import type {
  CompletionList,
  FoldingRange,
  Hover,
  Position,
  Range,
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

export function parseHtml(virtualDoc: TextDocument): HTMLDocument {
  return service().parseHTMLDocument(virtualDoc);
}

export function findLinkedTags(virtualDoc: TextDocument, position: Position): Range[] | null {
  return service().findLinkedEditingRanges(virtualDoc, position, parseHtml(virtualDoc));
}

export function foldHtml(virtualDoc: TextDocument): FoldingRange[] {
  return service().getFoldingRanges(virtualDoc);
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
