/**
 * embeddedCode.test.ts — formatting <script> and <style> around directives.
 */

import * as assert from 'assert';
import { format, type FormatterOptions } from '../../../src/server/features/formatter/index';

const OPTIONS: FormatterOptions = {
  indentSize: 2,
  useTabs: false,
  controlBlocksOnOwnLine: true,
  wrapAttributes: 'auto',
  maxLineLength: 0,
  preserveNewlines: true,
  endWithNewline: true,
};

/**
 * Formats the lines inside `tag`, returning them without their indentation.
 *
 * @param {string} tag - `script` or `style`.
 * @param {string[]} lines - Lines of code.
 * @param {Partial<FormatterOptions>} options - Options that differ from the defaults
 *   above.
 * @returns {string[]} The formatted lines.
 * @throws {AssertionError} If formatting again changes something, or if more than
 * whitespace changed.
 */
function inside(tag: string, lines: string[], options: Partial<FormatterOptions> = {}): string[] {
  const all = { ...OPTIONS, ...options };
  const source = `<${tag}>\n${lines.join('\n')}\n</${tag}>\n`;
  const out = format(source, all);
  assert.strictEqual(format(out, all), out, 'not idempotent');
  assert.strictEqual(out.replace(/\s/g, ''), source.replace(/\s/g, ''), 'only whitespace may change');
  return out.trimEnd().split('\n').slice(1, -1).map((l) => l.replace(/^ {2}/, ''));
}

describe('formatting embedded code', () => {
  it('formats CSS and indents it inside directives', () => {
    assert.deepStrictEqual(inside('style', ['.a{color:red;}', '<% if $B %>', '.b{color:$C}', '<% else %>', '.c{x:y}', '<% end_if %>']), [
      '.a {', '  color: red;', '}',
      '<% if $B %>', '  .b {', '    color: $C', '  }',
      '<% else %>', '  .c {', '    x: y', '  }',
      '<% end_if %>',
    ]);
  });

  it('keeps directives and variables that are part of a CSS value or selector', () => {
    assert.deepStrictEqual(
      inside('style', ['.c-$ID:hover, .d{width:{$W}px;color:<% if $B %>red<% else %>blue<% end_if %>;background:url("$Image.URL")}']),
      [
        '.c-$ID:hover,', '.d {', '  width: {$W}px;', '  color: <% if $B %>red<% else %>blue<% end_if %>;',
        '  background: url("$Image.URL")', '}',
      ]
    );
  });

  it('puts declarations inside a directive on their own lines', () => {
    assert.deepStrictEqual(inside('style', ['.a { <% if $B %>color: red;<% end_if %> x: y; }']), [
      '.a {', '  <% if $B %>', '    color: red;', '  <% end_if %>', '  x: y;', '}',
    ]);
  });

  it('lines directives up with the JavaScript around them', () => {
    assert.deepStrictEqual(
      inside('script', ['function a(){', '<% if $B %>', 'foo({x:1});', '<% else %>', 'bar();', '<% end_if %>', '}']),
      [
        'function a() {', '  <% if $B %>', '    foo({', '      x: 1', '    });', '  <% else %>', '    bar();', '  <% end_if %>', '}',
      ]
    );
  });

  it('never splits {$Variable}, which SilverStripe would stop recognising', () => {
    assert.deepStrictEqual(inside('script', ['var a={$Json};foo({$B.C("x")});']), [
      'var a = {$Json};',
      'foo({$B.C("x")});',
    ]);
  });

  it('keeps tags aligned when their branches do not close their braces', () => {
    assert.deepStrictEqual(
      inside('script', ['<% if $A %>', 'if(a){', '<% else %>', 'if(b){', '<% end_if %>', 'foo();', '}']).filter((l) => l.includes('<%')),
      ['<% if $A %>', '<% else %>', '<% end_if %>']
    );
  });

  it('leaves template literals as they are, directives included', () => {
    const literal = ['  <li>', '<% if $A %>', '     $Title', '<% end_if %>', '</li>`;'];
    const out = format(['<script>', 'a = `', ...literal, '</script>'].join('\n'), OPTIONS).split('\n');
    assert.deepStrictEqual(out.slice(2, 7), literal);
  });

  it('moves the later lines of comments and directives with the first', () => {
    assert.deepStrictEqual(
      inside('script', ['foo(function(){', '/* a', '     b */', '<% include X', '    A=$B %>', '});']),
      ['foo(function() {', '  /* a', '       b */', '  <% include X', '      A=$B %>', '});']
    );
    assert.deepStrictEqual(inside('style', ['    /* a', '         b */', '.a{x:y}']).slice(0, 2), ['/* a', '     b */']);
  });

  it('leaves other languages alone', () => {
    for (const tag of ['style type="text/less"', 'script type="text/x-handlebars"']) {
      const name = tag.split(' ')[0];
      const out = format(`<${tag}>\n{{#if a}}\n.b{c:d}\n</${name}>\n`, OPTIONS);
      assert.match(out, /\{\{#if a\}\}\n\s*\.b\{c:d\}/);
    }
  });
});
