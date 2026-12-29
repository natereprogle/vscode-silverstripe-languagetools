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

export interface EmbeddedService {
  /** Stable identifier of this mode, e.g. `'html'`. */
  id: HostLanguageMode;
  doComplete(
    virtualDocument: TextDocument,
    position: Position
  ): CompletionItem[] | CompletionList | null;
  doHover(virtualDocument: TextDocument, position: Position): Hover | null;
}

const services: Record<HostLanguageMode, EmbeddedService> = {
  html: htmlMode,
  css: cssMode,
  javascript: jsMode,
};

const VIRTUAL_URI_PREFIX = 'silverstripe-embedded://';
const VIRTUAL_EXT: Record<HostLanguageMode, string> = {
  html: '.html',
  css: '.css',
  javascript: '.js',
};
const VIRTUAL_LANGUAGE_ID: Record<HostLanguageMode, string> = {
  html: 'html',
  css: 'css',
  javascript: 'javascript',
};

/**
 * Determine the {@link EmbeddedLanguageMode} at `position` in `document`.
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

export function getEmbeddedService(
  mode: HostLanguageMode
): EmbeddedService {
  return services[mode];
}
