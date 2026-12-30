/**
 * backslash.test.ts — SS_W003, backslashes that SilverStripe removes.
 */

import * as assert from 'assert';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { detectBackslashes } from '../../../src/server/features/diagnostics/rules/backslashRule';
import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import { Project } from '../../../src/server/features/indexer/project';

// Backslashes in these templates are kept as written.
const raw = String.raw;
/**
 * The flagged text of each issue.
 *
 * @param {string} source - Template source.
 * @returns {string[]} From the first to the last backslash of each issue.
 */
const flagged = (source: string): string[] =>
  detectBackslashes(source).map((i) => source.slice(i.start, i.end));
/**
 * The flagged text of code inside `<script>`.
 *
 * @param {string} code - JavaScript.
 * @returns {string[]} As {@link flagged}.
 */
const script = (code: string): string[] => flagged(`<script>\n${code}\n</script>`);

describe('backslashRule', () => {
  it('groups the backslashes of one regex or string', () => {
    assert.deepStrictEqual(script(raw`x.match(/^\d{3}-\d+$/); y = 'it\'s'; z = "a\n";`), [
      raw`\d{3}-\d`,
      raw`\'`,
      raw`\n`,
    ]);
    assert.strictEqual(detectBackslashes(raw`<script>/\d\w/</script>`)[0].offsets.length, 2);
  });

  it('reports each line of a template literal separately', () => {
    assert.deepStrictEqual(script('a = `\\t1 \\t2\n\\t3`;'), [raw`\t1 \t`, raw`\t`]);
  });

  it('accepts backslashes that are already doubled', () => {
    assert.deepStrictEqual(script(raw`/^\\d+$/.test('it\\'s'); "\\\\";`), []);
    assert.deepStrictEqual(script(raw`a = 'it\\'s'; // \d`), []);
  });

  it('ignores comments, but not things that look like them', () => {
    assert.deepStrictEqual(script('// \\d\n/* \\d\n \\d */'), []);
    assert.deepStrictEqual(script(raw`a = "http://x\n"; b = /[/*]\d/; c = 4 / 2; // \d`), [
      raw`\n`,
      raw`\d`,
    ]);
  });

  it('covers <style> and HTML attributes, but not plain text', () => {
    assert.deepStrictEqual(flagged(raw`<style>/* \a */ .a::before { content: "\f101"; }</style>`), [raw`\f`]);
    assert.deepStrictEqual(flagged(raw`<input pattern="\d{4}-\d" title="ok">`), [raw`\d{4}-\d`]);
    assert.deepStrictEqual(flagged(raw`<p>C:\Users</p><!-- \d -->`), []);
  });

  it('leaves SilverStripe syntax alone', () => {
    assert.deepStrictEqual(flagged(raw`<a title="\$Foo \{$Foo} \<% if %>">$Date.Format("\d")</a>`), []);
    assert.deepStrictEqual(script(raw`<% if $A == "\d" %>x<% end_if %> <%-- "\d" --%> $B.C("\d")`), []);
    assert.deepStrictEqual(script(raw`a = /\$\d/`), [raw`\$\d`]);
  });

  it('reports a backslash at the end of a line anywhere', () => {
    const [issue] = detectBackslashes('<pre>\ncurl \\\n  x</pre>');
    assert.ok(issue.endsLine);
    assert.strictEqual(issue.line, 1);
    assert.deepStrictEqual(detectBackslashes('a\\\\\nb'), []);
    assert.strictEqual(script("a = 'x\\\ny'").length, 1);
  });

  it('honours ignore directives', () => {
    // Only the second of two equal problems should be left.
    const source = '<script>\n<%-- silverstripe-ignore next-line --%>\na = /\\d/;\nb = /\\w/;\n</script>';
    const document = TextDocument.create('file:///t.ss', 'silverstripe', 1, source);
    assert.deepStrictEqual(
      runDiagnostics(document, new Project()).map((d) => d.range.start.line),
      [3]
    );
  });

  it('stays fast on long unterminated strings', () => {
    const started = Date.now();
    script(`'${'\\\\d'.repeat(5000)}`);
    assert.ok(Date.now() - started < 1000);
  });

  it('explains the problem', () => {
    const document = TextDocument.create('file:///t.ss', 'silverstripe', 1, raw`<script>/\d/</script>`);
    const [diagnostic] = runDiagnostics(document, new Project());
    assert.match(String(diagnostic.message), /Did you mean "\\\\d"\?/);
  });
});
