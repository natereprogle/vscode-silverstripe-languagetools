/**
 * ssFormatter.test.ts
 *
 * Tests for the SS-specific formatting passes.  Includes a
 * regression case: JS lines inside `<script>` must keep their nested
 * indentation after running `applySSIndentation`.
 */

import * as assert from 'assert';
import {
  applySSIndentation,
  normalizeBlockTags,
} from '../../../src/server/features/formatter/ssFormatter';
import { format } from '../../../src/server/features/formatter';

const DEFAULT_INDENT = '    ';

const DEFAULT_FORMAT_OPTS = {
  indentSize: 4,
  useTabs: false,
  wrapAttributes: 'auto' as const,
  maxLineLength: 0,
  preserveNewlines: true,
  endWithNewline: true,
  controlBlocksOnOwnLine: true,
};

describe('ssFormatter.applySSIndentation()', () => {
  it('returns input unchanged when no SS blocks', () => {
    const input = '<p>Hello</p>';
    assert.strictEqual(applySSIndentation(input, DEFAULT_INDENT), '<p>Hello</p>');
  });

  it('indents content inside an if block', () => {
    const input = '<% if $A %>\n<p>X</p>\n<% end_if %>';
    const out = applySSIndentation(input, DEFAULT_INDENT);
    const lines = out.split('\n');
    assert.strictEqual(lines[0], '<% if $A %>');
    assert.strictEqual(lines[1], `${DEFAULT_INDENT}<p>X</p>`);
    assert.strictEqual(lines[2], '<% end_if %>');
  });

  it('handles else and else_if at the same depth as the if', () => {
    const input = [
      '<% if $A %>',
      '<p>A</p>',
      '<% else_if $B %>',
      '<p>B</p>',
      '<% else %>',
      '<p>C</p>',
      '<% end_if %>',
    ].join('\n');
    const out = applySSIndentation(input, DEFAULT_INDENT);
    const lines = out.split('\n');
    assert.strictEqual(lines[0], '<% if $A %>');
    assert.strictEqual(lines[1], `${DEFAULT_INDENT}<p>A</p>`);
    assert.strictEqual(lines[2], '<% else_if $B %>');
    assert.strictEqual(lines[3], `${DEFAULT_INDENT}<p>B</p>`);
    assert.strictEqual(lines[4], '<% else %>');
    assert.strictEqual(lines[5], `${DEFAULT_INDENT}<p>C</p>`);
    assert.strictEqual(lines[6], '<% end_if %>');
  });

  it('preserves nested JS indentation inside <script>', () => {
    // js-beautify will have indented JS lines with 4-space steps already.
    const input = [
      '<script>',
      '    function foo() {',
      '        if (x) {',
      '            bar();',
      '        }',
      '    }',
      '</script>',
    ].join('\n');

    const out = applySSIndentation(input, DEFAULT_INDENT);
    const lines = out.split('\n');

    assert.strictEqual(lines[0], '<script>');
    assert.strictEqual(
      lines[1],
      '    function foo() {',
      'function declaration must keep the 4-space JS indent (not be flattened).'
    );
    assert.strictEqual(
      lines[2],
      '        if (x) {',
      'nested `if (x) {` must keep its 8-space indent.'
    );
    assert.strictEqual(
      lines[3],
      '            bar();',
      'inner `bar();` must keep its 12-space indent.'
    );
    assert.strictEqual(lines[4], '        }');
    assert.strictEqual(lines[5], '    }');
    assert.strictEqual(lines[6], '</script>');
  });

  it('preserves nested CSS indentation inside <style>', () => {
    const input = [
      '<style>',
      '    .a {',
      '        color: red;',
      '    }',
      '</style>',
    ].join('\n');
    const out = applySSIndentation(input, DEFAULT_INDENT);
    const lines = out.split('\n');
    assert.strictEqual(lines[1], '    .a {');
    assert.strictEqual(lines[2], '        color: red;');
    assert.strictEqual(lines[3], '    }');
  });

  it('adds SS depth offset to JS lines inside <script> wrapped by <% if %>', () => {
    const input = [
      '<% if $X %>',
      '<script>',
      '    var a = 1;',
      '    if (a) {',
      '        var b = 2;',
      '    }',
      '</script>',
      '<% end_if %>',
    ].join('\n');
    const out = applySSIndentation(input, DEFAULT_INDENT);
    const lines = out.split('\n');

    assert.strictEqual(lines[0], '<% if $X %>');
    // `<script>` line was at column 0 in the input and is HTML content inside
    // the if block — that's `htmlStack=0 + ssDepth=1` × 4 = 4 spaces.
    assert.strictEqual(lines[1], `${DEFAULT_INDENT}<script>`);
    // First JS line: ssDepth offset (4) + original 4 = 8.
    assert.strictEqual(lines[2], `${DEFAULT_INDENT}${DEFAULT_INDENT}var a = 1;`);
    // Nested JS line: ssDepth offset (4) + original 8 = 12.
    assert.strictEqual(lines[4], `${DEFAULT_INDENT}${DEFAULT_INDENT}${DEFAULT_INDENT}var b = 2;`);
    assert.strictEqual(lines[7], '<% end_if %>');
  });
});

describe('ssFormatter.normalizeBlockTags()', () => {
  it('moves inline control tags onto their own lines', () => {
    const input = 'before<% if $A %>after';
    const out = normalizeBlockTags(input);
    const lines = out.split('\n');
    assert.deepStrictEqual(lines, ['before', '<% if $A %>', 'after']);
  });
});

describe('format() pipeline', () => {
  it('formats a script block with nested JS preserved', () => {
    const input = [
      '<script>',
      'function foo() {',
      'if (x) {',
      'bar();',
      '}',
      '}',
      '</script>',
      '',
    ].join('\n');
    const out = format(input, DEFAULT_FORMAT_OPTS);
    // js-beautify should produce nested indentation, applySSIndentation
    // must preserve it.  We check that "bar();" is indented deeper than
    // the function body.
    const barLine = out.split('\n').find((l) => l.includes('bar();'))!;
    const fnLine = out.split('\n').find((l) => l.startsWith(' ') && l.includes('function foo()'));
    assert.ok(fnLine, 'function foo() should have non-zero indent inside the script');
    const barIndent = (barLine.match(/^ */) ?? [''])[0].length;
    assert.ok(
      barIndent >= 8,
      `expected "bar();" to keep deep JS indent; got ${barIndent} spaces (line: ${JSON.stringify(barLine)})`
    );
  });

  // The original fix only covered scripts with no SS tags inside.  Scripts
  // that contain `<% if … %>` / `<%-- … --%>` were being corrupted because
  // the tokenizer's `<!-- __SSBLK_N__ -->` placeholders are not valid
  // JavaScript syntax — js-beautify's JS sub-formatter would re-tokenise
  // them as `< ! --__SSBLK_N__-- >`, then the restore step couldn't find
  // them, and the broken text leaked into the output.
  //
  // The fix switches js-beautify to `templating: ['erb']` and stops
  // protecting `<% %>` block tags entirely — js-beautify treats anything
  // between `<%` and `%>` as opaque at every formatting level.
  it('preserves SS block tags inside <script> without placeholder leakage', () => {
    const input = [
      '<script>',
      '    var a = 1;',
      '    <% if $X %>',
      '    var b = 2;',
      '    <% end_if %>',
      '    var c = 3;',
      '</script>',
      '',
    ].join('\n');
    const out = format(input, DEFAULT_FORMAT_OPTS);

    // No SS placeholder sentinels (broken or otherwise) should ever leak.
    assert.ok(!/__SSBLK_/.test(out), `placeholders leaked:\n${out}`);
    assert.ok(!/__SSCMT_/.test(out), `comment placeholders leaked:\n${out}`);
    assert.ok(!/__SSVAR_/.test(out), `variable placeholders leaked:\n${out}`);
    // The mangled `< !--__SSBLK_N__-- >` form must never appear either.
    assert.ok(!/< *! *--__SS/.test(out), `mangled placeholder leaked:\n${out}`);

    // The SS tags themselves must survive intact.
    assert.ok(out.includes('<% if $X %>'), `<% if %> missing from:\n${out}`);
    assert.ok(out.includes('<% end_if %>'), `<% end_if %> missing from:\n${out}`);

    // The JS variable declarations must still be present, each on its own
    // line (i.e. js-beautify actually processed the script as JS rather
    // than failing silently).
    const lines = out.split('\n');
    assert.ok(lines.some((l) => /^\s*var a = 1;\s*$/.test(l)), 'var a missing');
    assert.ok(lines.some((l) => /^\s*var b = 2;\s*$/.test(l)), 'var b missing');
    assert.ok(lines.some((l) => /^\s*var c = 3;\s*$/.test(l)), 'var c missing');
  });

  it('formats deeply-nested JS inside <script> when SS tags are present', () => {
    const input = [
      '<script>',
      'function outer() {',
      '    <% if $X %>',
      '    if (a) {',
      '        if (b) {',
      '            return 42;',
      '        }',
      '    }',
      '    <% end_if %>',
      '}',
      '</script>',
      '',
    ].join('\n');
    const out = format(input, DEFAULT_FORMAT_OPTS);
    const lines = out.split('\n');

    assert.ok(!/__SS(?:BLK|CMT|VAR)_/.test(out), `placeholder leakage:\n${out}`);

    const returnLine = lines.find((l) => l.includes('return 42;'));
    assert.ok(returnLine, `"return 42;" missing from:\n${out}`);
    const returnIndent = (returnLine!.match(/^ */) ?? [''])[0].length;
    // The deeply-nested return statement should sit at least 12 spaces in:
    // function body (4) + outer if (4) + inner if (4) = 12 minimum.
    assert.ok(
      returnIndent >= 12,
      `expected "return 42;" deeply indented; got ${returnIndent} spaces (line: ${JSON.stringify(returnLine)})`
    );
  });

  it('preserves SS template comments inside <script>', () => {
    const input = [
      '<script>',
      '<%-- this is an SS comment --%>',
      'var x = 1;',
      '</script>',
      '',
    ].join('\n');
    const out = format(input, DEFAULT_FORMAT_OPTS);
    assert.ok(!/__SSCMT_/.test(out), `placeholder leakage:\n${out}`);
    assert.ok(
      out.includes('<%-- this is an SS comment --%>'),
      `SS comment missing from:\n${out}`
    );
  });

  // Lines before and after formatting.
  const cases: Record<string, [string[], string[]]> = {
    'keeps attribute conditionals inline while splitting blocks around them': [
      ['<% if $A %><div class="<% if $B %>x<% end_if %>">hi</div><% end_if %>', '<p>after</p>'],
      ['<% if $A %>', '    <div class="<% if $B %>x<% end_if %>">hi</div>', '<% end_if %>', '<p>after</p>'],
    ],
    'never splits a template comment': [
      ['<%-- shows <% cached %> syntax --%>', '<p>a</p>'],
      ['<%-- shows <% cached %> syntax --%>', '<p>a</p>'],
    ],
    'indents cacheblock and custom blocks': [
      ['<% cacheblock $K %>', '<% tabs %>', '<p>a</p>', '<% end_tabs %>', '<% end_cacheblock %>'],
      ['<% cacheblock $K %>', '    <% tabs %>', '        <p>a</p>', '    <% end_tabs %>', '<% end_cacheblock %>'],
    ],
    'recovers after a conditional wrapper': [
      ['<div>', '<% if $A %><div class="w"><% end_if %>', '<p>a</p>', '<% if $A %></div><% end_if %>', '<p>b</p>', '</div>', '<p>c</p>'],
      ['<div>', '    <% if $A %>', '        <div class="w">', '    <% end_if %>', '    <p>a</p>', '    <% if $A %>', '        </div>', '    <% end_if %>', '    <p>b</p>', '</div>', '<p>c</p>'],
    ],
    'keeps the arguments of a multi-line include indented': [
      ['<div>', '<% include Foo', '    A=$B,', '    C=$D %>', '</div>'],
      ['<div>', '    <% include Foo', '        A=$B,', '        C=$D %>', '</div>'],
    ],
    'leaves <pre> alone': [
      ['<% if $A %>', '<pre>', 'a', '  b', '</pre>', '<% end_if %>'],
      ['<% if $A %>', '    <pre>', 'a', '  b', '</pre>', '<% end_if %>'],
    ],
    'leaves JavaScript template literals alone': [
      ['<% if $A %>', '<script>', 'const a = `x', '  y`;', '</script>', '<% end_if %>'],
      ['<% if $A %>', '    <script>', '        const a = `x', '  y`;', '    </script>', '<% end_if %>'],
    ],
  };
  for (const [name, [input, expected]] of Object.entries(cases)) {
    it(name, () => {
      const out = format(input.join('\n'), DEFAULT_FORMAT_OPTS);
      assert.deepStrictEqual(out.trimEnd().split('\n'), expected);
      assert.strictEqual(format(out, DEFAULT_FORMAT_OPTS), out, 'not idempotent');
    });
  }

  it('indents children of a tag whose attributes wrap', () => {
    const out = format('<div class="a" id="b"><p>x</p></div>', {
      ...DEFAULT_FORMAT_OPTS,
      wrapAttributes: 'force',
    });
    assert.match(out, /\n {4}<p>x<\/p>\n<\/div>/);
  });

  it('is idempotent (format(format(x)) === format(x))', () => {
    const input = [
      '<% if $X %>',
      '<p>Hello, $Name.XML.</p>',
      '<% end_if %>',
      '',
    ].join('\n');
    const once = format(input, DEFAULT_FORMAT_OPTS);
    const twice = format(once, DEFAULT_FORMAT_OPTS);
    assert.strictEqual(twice, once);
  });
});
