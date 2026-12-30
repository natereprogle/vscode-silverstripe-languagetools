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

/** The language service, once something has needed it. */
let lsCache: HtmlLanguageService | null = null;
/**
 * Creates the HTML language service on first use, and then keeps it.
 *
 * @returns {HtmlLanguageService} The shared service.
 */
function service(): HtmlLanguageService {
  if (!lsCache) {
    lsCache = getLanguageService();
  }
  return lsCache;
}

/**
 * Parses the HTML of a template.
 *
 * @param {TextDocument} virtualDoc - The template with its SilverStripe tags blanked.
 * @returns {HTMLDocument} The tree of elements.
 */
export function parseHtml(virtualDoc: TextDocument): HTMLDocument {
  return service().parseHTMLDocument(virtualDoc);
}

/**
 * Finds the names of an element's opening and closing tag.
 *
 * @param {TextDocument} virtualDoc - The template with its SilverStripe tags blanked.
 * @param {Position} position - The cursor, which must be in one of the names.
 * @returns {Range[] | null} Both ranges, or null when the cursor is not in such a name.
 */
export function findLinkedTags(virtualDoc: TextDocument, position: Position): Range[] | null {
  return service().findLinkedEditingRanges(virtualDoc, position, parseHtml(virtualDoc));
}

/**
 * Finds the elements and HTML comments that can be collapsed.
 *
 * @param {TextDocument} virtualDoc - The template with its SilverStripe tags blanked.
 * @returns {FoldingRange[]} The folds.
 */
export function foldHtml(virtualDoc: TextDocument): FoldingRange[] {
  return service().getFoldingRanges(virtualDoc);
}

/** Completion and hover for HTML. */
export const htmlMode: EmbeddedService = {
  id: 'html',
  /**
   * Completions for HTML.
   *
   * @param {TextDocument} virtualDoc - The template with its SilverStripe tags blanked.
   * @param {Position} position - The cursor.
   * @returns {CompletionList | null} What the HTML service offers there.
   */
  doComplete(virtualDoc: TextDocument, position: Position): CompletionList | null {
    const ls = service();
    const parsed = ls.parseHTMLDocument(virtualDoc);
    return ls.doComplete(virtualDoc, position, parsed);
  },
  /**
   * Hover for HTML.
   *
   * @param {TextDocument} virtualDoc - The template with its SilverStripe tags blanked.
   * @param {Position} position - The mouse position.
   * @returns {Hover | null} What the HTML service says about it, or null.
   */
  doHover(virtualDoc: TextDocument, position: Position): Hover | null {
    const ls = service();
    const parsed = ls.parseHTMLDocument(virtualDoc);
    return ls.doHover(virtualDoc, position, parsed);
  },
};
