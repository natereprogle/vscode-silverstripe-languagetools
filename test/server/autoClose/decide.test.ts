/**
 * decide.test.ts — auto-close decision tests.
 */

import * as assert from 'assert';
import { getAutoCloseInsertion } from '../../../src/server/features/autoClose/decideAutoClose';

describe('autoClose.decideAutoClose', () => {
  it('inserts SS closer when typing `>` after `<% if $A %>`', () => {
    const source = '<% if $A %>';
    const result = getAutoCloseInsertion(source, source.length);
    assert.ok(result);
    assert.strictEqual(result.kind, 'silverstripe');
    assert.strictEqual(result.snippet, '$0<% end_if %>');
  });

  it('inserts SS closer for uncached opener', () => {
    const source = '<% uncached %>';
    const result = getAutoCloseInsertion(source, source.length);
    assert.ok(result);
    assert.strictEqual(result.kind, 'silverstripe');
    assert.strictEqual(result.snippet, '$0<% end_uncached %>');
  });

  it('inserts HTML closer for ordinary tags', () => {
    const source = '<div>';
    const result = getAutoCloseInsertion(source, source.length);
    assert.ok(result);
    assert.strictEqual(result.kind, 'html');
    assert.strictEqual(result.snippet, '$0</div>');
  });

  it('skips void elements', () => {
    const result = getAutoCloseInsertion('<br>', 4);
    assert.strictEqual(result, undefined);
  });

  it('skips when an existing HTML closer is already present', () => {
    const source = '<div></div>';
    const result = getAutoCloseInsertion(source, 5);
    assert.strictEqual(result, undefined);
  });

  it('honours disabled settings', () => {
    const result = getAutoCloseInsertion('<% if $A %>', 11, {
      html: false,
      silverstripe: false,
    });
    assert.strictEqual(result, undefined);
  });

  it('skips a block that is already closed further down', () => {
    const source = '<% if $A %>\n  <p>text</p>\n<% end_if %>';
    assert.strictEqual(getAutoCloseInsertion(source, 11), undefined);
  });

  it('closes a new block nested inside a complete one', () => {
    const source = '<% if $A %>\n  <% if $B %>\n<% end_if %>';
    const result = getAutoCloseInsertion(source, source.indexOf('$B %>') + 5);
    assert.strictEqual(result?.snippet, '$0<% end_if %>');
  });

  /**
   * What is inserted at `|`.
   *
   * @param {string} text - Source with `|` just after the typed `>`.
   * @returns {string | undefined} The closing tag, or undefined when there is none.
   */
  const closer = (text: string): string | undefined =>
    // Leaves out the `$0`, which is where a snippet puts the cursor.
    getAutoCloseInsertion(text.replace('|', ''), text.indexOf('|'))?.snippet.slice(2);

  it('closes an element inside one of the same kind', () => {
    assert.strictEqual(closer('<div>\n  <div>|\n</div>'), '</div>');
    assert.strictEqual(closer('<div><div>|</div>'), '</div>');
    assert.strictEqual(closer('<div>\n  <div>|\n  </div>\n</div>'), undefined);
  });

  it('closes an element whose attributes contain directives', () => {
    assert.strictEqual(closer('<a <% if $B > 1 %>class="b"<% end_if %> href="$Link">|'), '</a>');
    assert.strictEqual(closer('<a title="a > b">|'), '</a>');
  });

  it('keeps the case of the name', () => {
    assert.strictEqual(closer('<clipPath>|'), '</clipPath>');
  });

  it('adds nothing where there is no start tag', () => {
    for (const text of ['<path/>|', '<BR>|', '</b>|', '<!-- <b>| -->', '<%-- <b>| --%>', 'a -->|', '<script>if (a <b>| c)</script>']) {
      assert.strictEqual(closer(text), undefined, text);
    }
  });
});
