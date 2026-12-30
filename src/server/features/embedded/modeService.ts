/**
 * modeService.ts
 *
 * The "router" for embedded language features.
 *
 * SilverStripe templates mix four languages — plain HTML, CSS (inside
 * `<style>`), JavaScript (inside `<script>`), and SilverStripe template
 * syntax (`<% … %>` and `<%-- … --%>`).  Most LSP requests
 * (`textDocument/completion`, `textDocument/hover`, …) arrive without
 * any indication of which language is active at the cursor; we have to
 * decide based on the document text.
 *
 * Responsibilities:
 *
 *   1. {@link getModeAt} — character-by-character scanner that returns
 *      the {@link EmbeddedLanguageMode} active at a given LSP
 *      `Position`.  The actual logic lives in `embeddedRegions.ts`.
 *
 *   2. {@link buildVirtualDocument} — build a TextDocument whose
 *      contents contain only the embedded language's slice (everything
 *      else is whitespace, so offsets / line numbers map 1:1 back to
 *      the real file).  This is what's handed to the language services.
 *
 *   3. {@link getEmbeddedService} — return the registered
 *      {@link EmbeddedService} for an `html`, `css`, or `javascript`
 *      mode.  Each service is a tiny object with `doComplete` /
 *      `doHover` methods backed by the corresponding library.
 *
 * To add a new embedded language (e.g. SCSS, TypeScript-in-script),
 * implement `EmbeddedService` in a sibling file, register it in
 * `services` below, and extend the mode detection in
 * `util/embeddedRegions.ts`.  No other changes required.
 */

import type {
  CompletionItem,
  CompletionList,
  Hover,
  Position,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';

import {
  buildVirtualDocumentContent,
  getLanguageModeAtOffset,
  type EmbeddedLanguageMode,
  type HostLanguageMode,
} from '../../util/embeddedRegions';
import { replaceLookups } from '../template/lookup';
import { htmlMode } from './htmlMode';
import { cssMode } from './cssMode';
import { jsMode } from './jsMode';

/**
 * What each embedded language must provide.  Positions are the same in the virtual
 * document as in the template.
 */
export interface EmbeddedService {
  /** Stable identifier of this mode, e.g. `'html'`. */
  id: HostLanguageMode;
  /**
   * Completions at a position.
   *
   * @param {TextDocument} virtualDocument - The template with other languages blanked.
   * @param {Position} position - The cursor.
   * @returns {CompletionItem[] | CompletionList | null} The completions, or null.
   */
  doComplete(
    virtualDocument: TextDocument,
    position: Position
  ): CompletionItem[] | CompletionList | null;
  /**
   * Hover at a position.
   *
   * @param {TextDocument} virtualDocument - The template with other languages blanked.
   * @param {Position} position - The mouse position.
   * @returns {Hover | null} What to show, or null.
   */
  doHover(virtualDocument: TextDocument, position: Position): Hover | null;
}

/** The service that answers for each language. */
const services: Record<HostLanguageMode, EmbeddedService> = {
  html: htmlMode,
  css: cssMode,
  javascript: jsMode,
};

/** Virtual documents only exist in memory; the URI just tells them apart. */
const VIRTUAL_URI_PREFIX = 'silverstripe-embedded://';
/** File extension of each language's virtual documents. */
const VIRTUAL_EXT: Record<HostLanguageMode, string> = {
  html: '.html',
  css: '.css',
  javascript: '.js',
};
/** Language ID of each language's virtual documents. */
const VIRTUAL_LANGUAGE_ID: Record<HostLanguageMode, string> = {
  html: 'html',
  css: 'css',
  javascript: 'javascript',
};

/**
 * Determine the {@link EmbeddedLanguageMode} at `position` in `document`.
 *
 * @param {TextDocument} document - The template.
 * @param {Position} position - The cursor.
 * @returns {EmbeddedLanguageMode} The language there, or whether it is in a SilverStripe
 *   tag or comment.
 */
export function getModeAt(
  document: TextDocument,
  position: Position
): EmbeddedLanguageMode {
  return getLanguageModeAtOffset(document.getText(), document.offsetAt(position));
}

/**
 * Build a virtual {@link TextDocument} matching the given embedded host
 * language.  Offsets / positions remain identical to the original document
 * because the masking strategy preserves character counts.
 *
 * @param {TextDocument} document - The template.
 * @param {HostLanguageMode} mode - The language to keep.
 * @returns {TextDocument} A new document in that language, with the same version as the
 *   template.
 */
export function buildVirtualDocument(
  document: TextDocument,
  mode: HostLanguageMode
): TextDocument {
  let content = buildVirtualDocumentContent(document.getText(), mode);
  if (mode !== 'html') {
    // `{$Width}px` would read as a block, so put a plain name in its place.
    content = replaceLookups(content, 'x', mode === 'javascript');
  }
  return TextDocument.create(
    `${VIRTUAL_URI_PREFIX}${encodeURIComponent(document.uri)}${VIRTUAL_EXT[mode]}`,
    VIRTUAL_LANGUAGE_ID[mode],
    document.version,
    content
  );
}

/**
 * The service for a language.
 *
 * @param {HostLanguageMode} mode - The language at the cursor.
 * @returns {EmbeddedService} Its completion and hover.
 */
export function getEmbeddedService(
  mode: HostLanguageMode
): EmbeddedService {
  return services[mode];
}
