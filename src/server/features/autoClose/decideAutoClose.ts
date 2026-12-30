/**
 * decideAutoClose.ts
 *
 * Pure decision logic for the auto-close-tag feature.  Given the source
 * text and the offset immediately after the user-typed `>`, decide whether
 * a closing tag (`</div>`, `<% end_if %>`, etc.) should be inserted.
 *
 * The actual snippet insertion stays on the client side (it requires the
 * VS Code editor's `insertSnippet` API), but every decision lives here so
 * tests and other front-ends can exercise the logic without a live editor.
 */

import type { Node } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { VOID_ELEMENTS } from '../../../shared/constants';
import { maskSilverStripe } from '../../util/embeddedRegions';
import { positionAt } from '../../util/offset';
import { parseHtml } from '../embedded/htmlMode';
import { blockNames, blockRole, matchBlocks, scanTags } from '../../util/ssTags';

/** Which kinds of tag are closed automatically. */
export interface AutoCloseSettings {
  html: boolean;
  silverstripe: boolean;
}

/** Used when the caller passes no settings: close both kinds. */
const DEFAULT_AUTO_CLOSE_SETTINGS: AutoCloseSettings = {
  html: true,
  silverstripe: true,
};

/** What to insert, and where. */
export interface AutoCloseResult {
  kind: 'html' | 'silverstripe';
  /** Snippet body to insert (e.g. `'$0</div>'` or `'$0<% end_if %>'`). */
  snippet: string;
  /** Line/character at which to insert the snippet (0-based, LSP-style). */
  position: { line: number; character: number };
}

/**
 * Decides what to insert after the user typed the `>` of a tag.
 *
 * A SilverStripe tag that ends at `offset` is handled first.  Otherwise the `>` can only
 * have ended an HTML tag.
 *
 * @param {string} source - Text of the template, including the `>` just typed.
 * @param {number} offset - Offset directly after that `>`.
 * @param {AutoCloseSettings} settings - Which kinds of tag to close.
 * @returns {AutoCloseResult | undefined} The closer to insert, or undefined when none is
 *   needed or wanted.
 */
export function getAutoCloseInsertion(
  source: string,
  offset: number,
  settings: AutoCloseSettings = DEFAULT_AUTO_CLOSE_SETTINGS
): AutoCloseResult | undefined {
  const tags = scanTags(source);
  // A SilverStripe tag that ends exactly here is the one just typed.
  const trigger = tags.find((tag) => tag.end === offset);
  if (trigger) {
    // Only tags that open a block, such as `<% if %>`, have a closer.
    if (!settings.silverstripe || blockRole(trigger.keyword, blockNames(tags)) !== 'open') {
      return undefined;
    }
    // Insert only when the template is short a closer, so that re-typing the
    // `%>` of a block that is already closed doesn't add a second one.
    const needsCloser = matchBlocks(source, tags).unclosed.some(
      (tag) => tag.keyword === trigger.keyword
    );
    return needsCloser
      ? {
          kind: 'silverstripe',
          snippet: `$0<% end_${trigger.keyword} %>`,
          position: positionAt(source, offset),
        }
      : undefined;
  }

  // No SilverStripe tag ends here, so see if an HTML start tag does.
  const name = settings.html ? unclosedElementAt(source, offset) : undefined;
  return name
    ? { kind: 'html', snippet: `$0</${name}>`, position: positionAt(source, offset) }
    : undefined;
}

/**
 * Name of the element whose start tag ends at `offset`, if it needs a closer.
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - Offset directly after the start tag's `>`.
 * @returns {string | undefined} The element's name as typed, or undefined when it needs
 *   no closer.
 */
function unclosedElementAt(source: string, offset: number): string | undefined {
  // Blank SilverStripe tags, whose quotes and `>` would confuse the HTML parser.
  const html = TextDocument.create('', 'html', 0, maskSilverStripe(source));
  const element = parseHtml(html).findNodeBefore(offset);
  const name = element.tag;
  if (
    // Not a start tag that ends here, `<br/>`, or an element that never has a closer.
    !name ||
    element.startTagEnd !== offset ||
    source[offset - 2] === '/' ||
    VOID_ELEMENTS.has(name.toLowerCase())
  ) {
    return undefined;
  }
  // A new `<div>` inside a complete one takes the outer `</div>`, which leaves
  // the outer element without a closer.
  for (let node: Node | undefined = element; node; node = node.parent) {
    if (node.tag?.toLowerCase() === name.toLowerCase() && node.endTagStart === undefined) {
      return name;
    }
  }
  return undefined;
}
