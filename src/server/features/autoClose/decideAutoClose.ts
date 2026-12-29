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

export interface AutoCloseSettings {
  html: boolean;
  silverstripe: boolean;
}

const DEFAULT_AUTO_CLOSE_SETTINGS: AutoCloseSettings = {
  html: true,
  silverstripe: true,
};

export interface AutoCloseResult {
  kind: 'html' | 'silverstripe';
  /** Snippet body to insert (e.g. `'$0</div>'` or `'$0<% end_if %>'`). */
  snippet: string;
  /** Line/character at which to insert the snippet (0-based, LSP-style). */
  position: { line: number; character: number };
}

export function getAutoCloseInsertion(
  source: string,
  offset: number,
  settings: AutoCloseSettings = DEFAULT_AUTO_CLOSE_SETTINGS
): AutoCloseResult | undefined {
  const tags = scanTags(source);
  const trigger = tags.find((tag) => tag.end === offset);
  if (trigger) {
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

  const name = settings.html ? unclosedElementAt(source, offset) : undefined;
  return name
    ? { kind: 'html', snippet: `$0</${name}>`, position: positionAt(source, offset) }
    : undefined;
}

/** Name of the element whose start tag ends at `offset`, if it needs a closer. */
function unclosedElementAt(source: string, offset: number): string | undefined {
  const html = TextDocument.create('', 'html', 0, maskSilverStripe(source));
  const element = parseHtml(html).findNodeBefore(offset);
  const name = element.tag;
  if (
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
