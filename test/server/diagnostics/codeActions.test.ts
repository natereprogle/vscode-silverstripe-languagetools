/**
 * codeActions.test.ts
 *
 * Applies each quick fix to the document and checks the resulting text, and
 * that the diagnostic it was offered for is gone.
 */

import * as assert from 'assert';
import type { Diagnostic, Range } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { buildCodeActions } from '../../../src/server/features/diagnostics/codeActions';
import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import { Project } from '../../../src/server/features/indexer/project';
import { DEFAULTS } from '../../../src/server/settings';

/**
 * A document with this text.
 *
 * @param {string} source - Template source.
 * @returns {TextDocument} The document.
 */
const open = (source: string) => TextDocument.create('file:///t.ss', 'silverstripe', 1, source);
/**
 * Every diagnostic, without anything indexed.
 *
 * @param {string} source - Template source.
 * @returns {Diagnostic[]} The diagnostics.
 */
const diagnose = (source: string): Diagnostic[] => runDiagnostics(open(source), new Project());

/**
 * The lightbulb entries for a range.
 *
 * @param {string} source - Template source.
 * @param {Range} range - The selection.  Defaults to the first diagnostic.
 * @param {Diagnostic[]} diagnostics - The diagnostics in it.  Defaults to all in the
 *   file.
 * @returns {CodeAction[]} The entries.
 */
function actions(source: string, range?: Range, diagnostics = diagnose(source)) {
  const document = open(source);
  return buildCodeActions(
    {
      textDocument: { uri: document.uri },
      range: range ?? diagnostics[0].range,
      context: { diagnostics },
    },
    document,
    { project: new Project(), extractInclude: DEFAULTS.extractInclude }
  );
}

/**
 * Applies one of those entries.
 *
 * @param {string} source - Template source.
 * @param {RegExp} title - Matches its title.
 * @param {Range} range - The selection.
 * @returns {string} The source afterwards.
 * @throws {AssertionError} If it is not offered.
 */
function apply(source: string, title: RegExp, range?: Range): string {
  const action = actions(source, range).find((a) => title.test(a.title));
  assert.ok(action, `no quick fix matching ${title}`);
  return TextDocument.applyEdits(open(source), action.edit!.changes!['file:///t.ss']);
}

/**
 * A selection over several lines.
 *
 * @param {number} from - First line, from 0.
 * @param {number} to - Last line.
 * @returns {Range} The range.
 */
const lines = (from: number, to: number): Range => ({
  start: { line: from, character: 0 },
  end: { line: to, character: 1 },
});

describe('quick fixes', () => {
  it('reports each rule with its code', () => {
    /**
     * The codes of all diagnostics.
     *
     * @param {string} source - Template source.
     * @returns {(string | number | undefined)[]} One for each.
     */
    const codes = (source: string) => diagnose(source).map((d) => d.code);
    assert.deepStrictEqual(codes('<% if $A %>'), ['SS_E001']);
    assert.deepStrictEqual(codes('<% end_if %>'), ['SS_E001']);
    assert.deepStrictEqual(codes('<% if A %><% end_if %>'), ['SS_W001']);
    assert.deepStrictEqual(codes('<!-- a -->'), ['SS_H001']);
  });

  it('adds a missing $', () => {
    const fixed = apply('<% if Foo %>x<% end_if %>', /prefix/);
    assert.strictEqual(fixed, '<% if $Foo %>x<% end_if %>');
    assert.deepStrictEqual(diagnose(fixed), []);
  });

  it('adds every missing $ in the file, except on suppressed lines', () => {
    const source = [
      '<% if Foo && Bar %>',
      '<%-- silverstripe-ignore next-line --%>',
      '<% if Kept %><% end_if %>',
      '<% loop Items %><% end_loop %>',
      '<% end_if %>',
    ].join('\n');
    const fixed = apply(source, /prefix: all instances/);
    assert.strictEqual(
      fixed,
      // `$$` is how a replacement writes a single `$`.
      source.replace('Foo && Bar', '$$Foo && $$Bar').replace('Items', '$$Items')
    );
    assert.deepStrictEqual(diagnose(fixed), []);
    assert.strictEqual(actions(source).filter((a) => /prefix: all/.test(a.title)).length, 1);
  });

  it('does not offer to fix all when there is only one missing $', () => {
    const titles = actions('<% if Foo %>x<% end_if %>').map((a) => a.title);
    assert.ok(!titles.some((t) => /prefix: all/.test(t)));
  });

  it('escapes the backslashes of one literal, or all of them', () => {
    const source = String.raw`<script>a = /\d-\d/; b = 'it\'s';</script><a title="C:\x">`;
    const one = apply(source, /backslashes: this/);
    assert.strictEqual(one, source.replace(String.raw`/\d-\d/`, String.raw`/\\d-\\d/`));
    const all = apply(source, /backslashes: all/);
    assert.strictEqual(all, source.replace(/\\/g, '\\\\'));
    assert.deepStrictEqual(diagnose(all), []);
    assert.strictEqual(actions(source).filter((a) => /backslashes: all/.test(a.title)).length, 1);
  });

  it('replaces one HTML comment, or all of them', () => {
    const source = '<!-- a -->\n<p></p>\n<!-- b\n c -->';
    assert.strictEqual(apply(source, /this instance/), '<%-- a --%>\n<p></p>\n<!-- b\n c -->');
    assert.strictEqual(apply(source, /all instances/), '<%-- a --%>\n<p></p>\n<%-- b\n c --%>');
    assert.strictEqual(actions(source).filter((a) => /all instances/.test(a.title)).length, 1);
  });

  it('leaves suppressed HTML comments alone when replacing all', () => {
    const kept = '<%-- silverstripe-ignore next-line --%>\n<!-- b -->';
    assert.strictEqual(apply(`<!-- a -->\n${kept}`, /Replace.*all instances/), `<%-- a --%>\n${kept}`);
  });

  it('does not nest template comments', () => {
    assert.strictEqual(apply('<!-- a <%-- b --%> c -->', /this instance/), '<%-- a  b  c --%>');
  });

  it('suppresses one line, keeping its indentation', () => {
    const fixed = apply('<div>\n    <!-- a -->\n</div>', /for this line/);
    assert.strictEqual(
      fixed,
      '<div>\n    <%-- silverstripe-ignore next-line --%>\n    <!-- a -->\n</div>'
    );
    assert.deepStrictEqual(diagnose(fixed), []);
  });

  it('suppresses the whole file', () => {
    assert.deepStrictEqual(diagnose(apply('<!-- a -->\n<% if $A %>', /in this file/)), []);
  });

  describe('wrapping a selection', () => {
    const disable = '<%-- silverstripe-ignore disable --%>';
    const enable = '<%-- silverstripe-ignore enable --%>';

    it('suppresses only the selected lines', () => {
      const fixed = apply('<!-- a -->\n<!-- b -->\n<!-- c -->\n', /wrap selection/, lines(0, 1));
      assert.strictEqual(fixed, `${disable}\n<!-- a -->\n<!-- b -->\n${enable}\n<!-- c -->\n`);
      assert.deepStrictEqual(diagnose(fixed).map((d) => d.range.start.line), [4]);
    });

    it('works on the last line of a file with no final newline', () => {
      const fixed = apply('<!-- a -->\n<!-- b -->', /wrap selection/, lines(0, 1));
      assert.strictEqual(fixed.trimEnd(), `${disable}\n<!-- a -->\n<!-- b -->\n${enable}`);
      assert.deepStrictEqual(diagnose(fixed), []);
    });

    it('adds no extra lines when the selection starts on a blank line', () => {
      const fixed = apply('\n<!-- a -->\n<p></p>', /wrap selection/, lines(0, 1));
      assert.strictEqual(fixed, `${disable}\n\n<!-- a -->\n${enable}\n<p></p>`);
    });
  });

  it('ignores diagnostics from other extensions', () => {
    const other = { ...diagnose('<!-- a -->')[0], source: 'eslint' };
    const fixes = actions('<!-- a -->', other.range, [other]).filter((a) => a.kind === 'quickfix');
    assert.deepStrictEqual(fixes, []);
  });
});
