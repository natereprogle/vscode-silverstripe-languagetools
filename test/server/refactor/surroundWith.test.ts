/**
 * surroundWith.test.ts — "Surround with <% if %>".  `[[` and `]]` mark the selection.
 */

import * as assert from 'assert';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { getSurroundActions } from '../../../src/server/features/refactor/surroundWith';

/**
 * What the lightbulb offers for a selection.
 *
 * @param {string} marked - Source with the selection between `[[` and `]]`.
 * @returns {{ document: TextDocument; found: CodeAction[]; }} The document and the
 *   entries.
 */
function actions(marked: string) {
  const from = marked.indexOf('[[');
  // Two less, because `[[` is removed.
  const to = marked.indexOf(']]') - 2;
  const document = TextDocument.create('file:///t.ss', 'silverstripe', 1, marked.replace('[[', '').replace(']]', ''));
  const range = { start: document.positionAt(from), end: document.positionAt(to) };
  return { document, found: getSurroundActions(document, range) };
}

/**
 * The document afterwards, with two spaces for each level.
 *
 * @param {string} marked - Source with the selection marked.
 * @param {string} keyword - The block to put around it.
 * @returns {string} The source.
 * @throws {AssertionError} If that block is not offered.
 */
function surround(marked: string, keyword = 'if'): string {
  const { document, found } = actions(marked);
  const action = found.find((a) => a.title === `Surround with <% ${keyword} %>`);
  assert.ok(action, `${keyword} was not offered for ${marked}`);
  const [, range, parts] = action.command!.arguments!;
  // Does what the editor does with a snippet: joins the parts with its own indentation,
  // keeps the default text of a placeholder, and removes escapes.
  const text = (parts as string[])
    .join('  ')
    .replace(/\$\{1:((?:\\.|[^}])*)\}|\$0/g, '$1')
    .replace(/\\([\\$}])/g, '$1');
  return TextDocument.applyEdits(document, [{ range, newText: text }]);
}

/**
 * The blocks on offer for a selection.
 *
 * @param {string} marked - Source with the selection marked.
 * @returns {string[]} Their keywords.
 */
const offered = (marked: string): string[] => actions(marked).found.map((a) => /<% (\w+)/.exec(a.title)![1]);

describe('surround with', () => {
  it('puts blocks on their own lines when whole lines are selected', () => {
    assert.strictEqual(
      surround('<div>\n    [[<p>$Title</p>\n    <p>\n        a\n\n    </p>]]\n</div>'),
      '<div>\n    <% if $Condition %>\n      <p>$Title</p>\n      <p>\n          a\n\n      </p>\n    <% end_if %>\n</div>'
    );
    assert.strictEqual(surround('[[<p>a</p>\n]]', 'loop'), '<% loop $Items %>\n  <p>a</p>\n<% end_loop %>\n');
    assert.strictEqual(surround('[[<a>\r\n</a>]]\r\n', 'with'), '<% with $Value %>\r\n  <a>\r\n  </a>\r\n<% end_with %>\r\n');
  });

  it('stays on the line otherwise', () => {
    assert.strictEqual(surround('<p>[[$Title]] by me</p>'), '<p><% if $Condition %>$Title<% end_if %> by me</p>');
    assert.strictEqual(surround('<p>[[Hello]]</p>', 'cached'), '<p><% cached $CacheKey %>Hello<% end_cached %></p>');
  });

  it('keeps the text exactly, including what snippets treat as special', () => {
    assert.strictEqual(
      surround('<p>[[{$Title} \\\\d ${x}]]</p>'),
      '<p><% if $Condition %>{$Title} \\\\d ${x}<% end_if %></p>'
    );
  });

  it('does not move lines where whitespace shows', () => {
    assert.strictEqual(
      surround('[[<div>\n<pre>\na\n  b</pre>\n</div>]]'),
      '<% if $Condition %>\n  <div>\n  <pre>\na\n  b</pre>\n  </div>\n<% end_if %>'
    );
    assert.strictEqual(surround('<pre>\n[[$A]]\n</pre>'), '<pre>\n<% if $Condition %>$A<% end_if %>\n</pre>');
    assert.strictEqual(
      surround('[[<script>\nlet a = `\nb`;\n</script>]]'),
      '<% if $Condition %>\n  <script>\n  let a = `\nb`;\n  </script>\n<% end_if %>'
    );
  });

  it('works inside attributes', () => {
    assert.strictEqual(
      surround('<a class="b [[active]]">'),
      '<a class="b <% if $Condition %>active<% end_if %>">'
    );
    assert.strictEqual(surround('<input [[checked]]>'), '<input <% if $Condition %>checked<% end_if %>>');
    assert.strictEqual(surround('<a [[href="$Link"]] id="b">'), '<a <% if $Condition %>href="$Link"<% end_if %> id="b">');
  });

  it('is not offered when it would break the template', () => {
    for (const marked of [
      '[[]]<p></p>',
      '[[  ]]<p></p>',
      '<% if $A %>[[a<% end_if %>]]',
      '[[<% if $A %>a]]<% end_if %>',
      '<% if $A %>[[a<% else %>b]]<% end_if %>',
      '<% [[if]] $A %><% end_if %>',
      '$Ti[[tle]]',
      '$A[[.B]]',
      '<[[p]]>a</p>',
      '<p>a[[</]]p>',
      '<a [[class="b]]">',
      '<a class="[[b" id="c]]">',
      '<a cl[[ass]]="b">',
      '<%-- [[a]] --%>',
    ]) {
      assert.deepStrictEqual(offered(marked), [], marked);
    }
  });

  it('leaves out cached where SilverStripe rejects it', () => {
    const all = ['if', 'loop', 'with', 'cached'];
    assert.deepStrictEqual(offered('<% loop $A %>[[$B]]<% end_loop %>'), all);
    assert.deepStrictEqual(offered('<% cached $A %><% if $B %>[[$C]]<% end_if %><% end_cached %>'), all);
    assert.deepStrictEqual(offered('<% cached $A %><% loop $B %>[[$C]]<% end_loop %><% end_cached %>'), ['if', 'loop', 'with']);
    assert.deepStrictEqual(offered('[[<% loop $B %><% cached $C %>c<% end_cached %><% end_loop %>]]'), ['if', 'loop', 'with']);
    assert.deepStrictEqual(offered('<% cached $A %>[[<% cached $C %>c<% end_cached %>]]<% end_cached %>'), ['if', 'cached']);
  });
});
