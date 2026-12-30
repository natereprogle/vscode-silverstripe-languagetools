/**
 * linkedTags.test.ts — which tag names are edited together.
 */

import * as assert from 'assert';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { getLinkedTags } from '../../../src/server/features/embedded/linkedTags';

/**
 * The text with linked names in brackets, for the cursor at `|`.
 *
 * @param {string} text - Source with `|` at the cursor.
 * @returns {string | null} The marked source, or null when nothing is linked.
 */
function linked(text: string): string | null {
  const offset = text.indexOf('|');
  const document = TextDocument.create('file:///a.ss', 'silverstripe', 1, text.replace('|', ''));
  const result = getLinkedTags(document, document.positionAt(offset));
  return (
    result &&
    TextDocument.applyEdits(
      document,
      result.ranges.map((range) => ({ range, newText: `[${document.getText(range)}]` }))
    )
  );
}

describe('linked tags', () => {
  it('links both names, from either one', () => {
    assert.strictEqual(linked('<h1|>a</h1>'), '<[h1]>a</[h1]>');
    assert.strictEqual(linked('<h1>a</h|1>'), '<[h1]>a</[h1]>');
    assert.strictEqual(linked('<my-tag| a="b">\n</my-tag>'), '<[my-tag] a="b">\n</[my-tag]>');
  });

  it('works around directives', () => {
    assert.strictEqual(
      linked('<% if $A > 1 %><div| <% if $B %>class="b"<% end_if %>><div>$C</div></div><% end_if %>'),
      '<% if $A > 1 %><[div] <% if $B %>class="b"<% end_if %>><div>$C</div></[div]><% end_if %>'
    );
  });

  it('keeps the pair linked while a name is empty', () => {
    assert.strictEqual(linked('<|>a</>'), '<[]>a</[]>');
    assert.strictEqual(linked('<h|>a</h>'), '<[h]>a</[h]>');
  });

  it('does not link a tag that is still being typed to its parent\'s closer', () => {
    assert.strictEqual(linked('<div>\n  <div|\n</div>'), null);
  });

  it('has nothing to link elsewhere', () => {
    for (const text of ['<h1 a|="b">a</h1>', '<h1>a|</h1>', '<br|>', '<% i|f $A %><% end_if %>', '<%-- <b|></b> --%>', '<script>"<b|></b>"</script>', '<div|>']) {
      assert.strictEqual(linked(text), null, text);
    }
  });
});
