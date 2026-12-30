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

/** The language service, once something has needed it. */
let lsCache: CssLanguageService | null = null;
/**
 * Creates the CSS language service on first use, and then keeps it.
 *
 * @returns {CssLanguageService} The shared service.
 */
function service(): CssLanguageService {
  if (!lsCache) {
    lsCache = getCSSLanguageService();
  }
  return lsCache;
}

/** Completion and hover inside `<style>`. */
export const cssMode: EmbeddedService = {
  id: 'css',
  /**
   * Completions for CSS.
   *
   * @param {TextDocument} virtualDoc - The template with everything but CSS blanked.
   * @param {Position} position - The cursor.
   * @returns {CompletionList | null} What the CSS service offers there.
   */
  doComplete(virtualDoc: TextDocument, position: Position): CompletionList | null {
    const ls = service();
    const parsed = ls.parseStylesheet(virtualDoc);
    return ls.doComplete(virtualDoc, position, parsed);
  },
  /**
   * Hover for CSS.
   *
   * @param {TextDocument} virtualDoc - The template with everything but CSS blanked.
   * @param {Position} position - The mouse position.
   * @returns {Hover | null} What the CSS service says about it, or null.
   */
  doHover(virtualDoc: TextDocument, position: Position): Hover | null {
    const ls = service();
    const parsed = ls.parseStylesheet(virtualDoc);
    return ls.doHover(virtualDoc, position, parsed);
  },
};
