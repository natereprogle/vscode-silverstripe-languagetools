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

/**
 * Finds the two tag names to edit together at the cursor.
 *
 * @param {TextDocument} document - The template.
 * @param {Position} position - The cursor.
 * @returns {LinkedEditingRanges | null} Both names and what may be typed in them, or null
 *   when there is no pair.
 */
export function getLinkedTags(document: TextDocument, position: Position): LinkedEditingRanges | null {
  // In a script, style or SilverStripe tag there are no HTML tags to link.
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
