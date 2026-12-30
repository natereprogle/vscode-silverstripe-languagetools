/**
 * folding.test.ts — which lines stay visible when a template is collapsed.
 */

import * as assert from 'assert';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { getFoldingRanges } from '../../../src/server/features/folding/folding';

/**
 * Folds as `first-last`, counting lines from 1 as the editor does.
 *
 * @param {string[]} lines - Lines of the template.
 * @param {string} eol - Line ending between them.
 * @returns {string[]} One entry for each fold.
 */
function folds(lines: string[], eol = '\n'): string[] {
  const document = TextDocument.create('file:///a.ss', 'silverstripe', 1, lines.join(eol));
  return getFoldingRanges(document).map((r) => `${r.startLine + 1}-${r.endLine + 1}`);
}

describe('folding', () => {
  it('leaves the closing tag visible, whatever the indentation or line endings', () => {
    const lines = ['<% if $A %>', '  a', '<% end_if %>', '<% loop $B %>', 'b', '      <% end_loop %>'];
    assert.deepStrictEqual(folds(lines), ['1-2', '4-5']);
    assert.deepStrictEqual(folds(lines, '\r\n'), ['1-2', '4-5']);
  });

  it('folds each branch on its own', () => {
    assert.deepStrictEqual(
      folds(['<% if $A %>', 'a', '<% else_if $B %>', 'b', '<% else %>', 'c', '<% end_if %>']),
      ['1-2', '3-4', '5-6']
    );
  });

  it('folds nested and custom blocks, and elements', () => {
    assert.deepStrictEqual(
      folds(['<div>', '<% with $A %>', '<% box %>', 'a', '<% end_box %>', '<% end_with %>', '</div>']),
      ['1-6', '2-5', '3-4']
    );
  });

  it('has nothing to fold in one line, or in a block that never closes', () => {
    assert.deepStrictEqual(folds(['<% if $A %>a<% end_if %>', '<% if $A %>', '<% end_if %>', '<% loop $B %>', 'b']), []);
  });

  it('still folds blocks inside one that never closes', () => {
    assert.deepStrictEqual(folds(['<% if $A %>', '<% loop $B %>', 'b', '<% end_loop %>']), ['2-3']);
  });

  it('folds the largest when two start on one line', () => {
    assert.deepStrictEqual(folds(['<li><% if $A %>', 'a', '<% end_if %>', '</li>']), ['1-3']);
  });

  it('folds comments and tags that span lines', () => {
    assert.deepStrictEqual(
      folds(['<%--', '<% if $A %>', 'a', '<% end_if %>', '--%>', '<!-- a', 'b -->', '<% include X', 'A=1,', 'B=2 %>']),
      ['1-4', '6-7', '8-10']
    );
  });

  it('folds code in scripts and styles, ignoring brackets in strings and comments', () => {
    assert.deepStrictEqual(
      folds([
        '<script>', 'foo(function() {', '<% if $A %>', 'a = "}"; // }', '<% end_if %>', '});', '</script>',
        '<style>', '.a {', 'width: {$W}px;', '}', '</style>',
      ]),
      ['1-6', '2-5', '3-4', '8-11', '9-10']
    );
  });

  it('keeps line numbers right after an emoji', () => {
    // An emoji takes two units of a string, which must not shift what follows.
    const party = '\u{1F389}'.repeat(12);
    const style = ['<style>', '.a {', 'x: y', '}', '</style>'];
    assert.deepStrictEqual(folds([party, ...style, party, '', '', ...style]), ['2-5', '3-4', '10-13', '11-12']);
  });
});
