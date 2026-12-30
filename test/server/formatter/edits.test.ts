/**
 * edits.test.ts — Format Document and Format Selection as text edits.
 */

import * as assert from 'assert';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { formatDocument, formatRange } from '../../../src/server/features/formatter/edits';
import type { FormatSettings } from '../../../src/server/settings';

// Null leaves indentation to the editor.
const SETTINGS: FormatSettings = {
  indentSize: null,
  useTabs: null,
  controlBlocksOnOwnLine: true,
  wrapAttributes: 'auto',
  maxLineLength: 0,
  endWithNewline: true,
  preserveNewlines: true,
};
const EDITOR = { tabSize: 2, insertSpaces: true };
/**
 * A document with this text.
 *
 * @param {string} source - Template source.
 * @returns {TextDocument} The document.
 */
const open = (source: string) => TextDocument.create('file:///t.ss', 'silverstripe', 1, source);

/**
 * Formats a whole document.
 *
 * @param {string} source - Template source.
 * @param {Partial<FormatSettings>} settings - Settings that differ from the defaults
 *   above.
 * @param {{ tabSize: number; insertSpaces: boolean; }} editor - The editor's own
 *   indentation.
 * @returns {string} The source afterwards.
 */
function whole(source: string, settings: Partial<FormatSettings> = {}, editor = EDITOR): string {
  const document = open(source);
  return TextDocument.applyEdits(document, formatDocument(document, { ...SETTINGS, ...settings }, editor));
}

describe('formatting edits', () => {
  it('uses the editor indentation unless a setting overrides it', () => {
    const source = '<div>\n<p>a</p>\n</div>\n';
    assert.strictEqual(whole(source), '<div>\n  <p>a</p>\n</div>\n');
    assert.strictEqual(whole(source, { indentSize: 4 }), '<div>\n    <p>a</p>\n</div>\n');
    assert.strictEqual(whole(source, {}, { tabSize: 4, insertSpaces: false }), '<div>\n\t<p>a</p>\n</div>\n');
    assert.strictEqual(whole(source, { useTabs: true }), '<div>\n\t<p>a</p>\n</div>\n');
  });

  it('returns no edits when nothing changes', () => {
    assert.deepStrictEqual(formatDocument(open('<p>a</p>\n'), SETTINGS, EDITOR), []);
    assert.deepStrictEqual(formatDocument(open('\n'), SETTINGS, EDITOR), []);
  });

  it('keeps Windows line endings', () => {
    assert.strictEqual(
      whole('<% if $A %>\r\n<p>a</p>\r\n<% end_if %>\r\n'),
      '<% if $A %>\r\n  <p>a</p>\r\n<% end_if %>\r\n'
    );
  });

  it('formats whole selected lines and nothing else', () => {
    const document = open('<b>   x</b>\n<div>\n<p>a</p>\n</div>\n<b>   y</b>\n');
    // Starts and ends in the middle of a line.  The lines around it are badly spaced on
    // purpose.
    const range = { start: { line: 1, character: 3 }, end: { line: 3, character: 2 } };
    assert.strictEqual(
      TextDocument.applyEdits(document, formatRange(document, range, SETTINGS, EDITOR)),
      '<b>   x</b>\n<div>\n  <p>a</p>\n</div>\n<b>   y</b>\n'
    );
  });
});
