/**
 * linkedTags.ts
 *
 * Finds the opening and closing tag names that should be edited together.
 */

import type { LinkedEditingRanges, Position } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { findLinkedTags, parseHtml } from './htmlMode';
import { buildVirtualDocument, getModeAt } from './modeService';

/** What a tag name may contain.  Typing anything else ends the linked edit. */
const TAG_NAME = '[\\w:.-]*';

export function getLinkedTags(document: TextDocument, position: Position): LinkedEditingRanges | null {
  if (getModeAt(document, position) !== 'html') {
    return null;
  }
  const html = buildVirtualDocument(document, 'html');
  // While `<div` is still being typed, the `</div>` it finds belongs to a parent.
  if (parseHtml(html).findNodeAt(html.offsetAt(position)).startTagEnd === undefined) {
    return null;
  }
  const ranges = findLinkedTags(html, position);
  return ranges && { ranges, wordPattern: TAG_NAME };
}
