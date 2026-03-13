/**
 * formatter.test.ts
 *
 * Unit tests for the full formatting pipeline (format()), the SS indentation
 * pass (applySSIndentation()), and formatter idempotency.
 *
 * These tests run with plain Mocha (no VS Code environment needed).
 */

import * as assert from 'assert';
import { format, FormatterOptions } from '../../formatter/index';
import { applySSIndentation, normalizeBlockTags } from '../../formatter/ssFormatter';

// ─── Default options used across tests ───────────────────────────────────────

const DEFAULT_OPTIONS: FormatterOptions = {
  indentSize: 4,
  useTabs: false,
  controlBlocksOnOwnLine: true,
  wrapAttributes: 'auto',
  maxLineLength: 0,
  preserveNewlines: true,
  endWithNewline: false, // Off by default in tests to avoid trailing-newline noise.
};

function fmt(src: string, overrides: Partial<FormatterOptions> = {}): string {
  return format(src.trim(), { ...DEFAULT_OPTIONS, ...overrides });
}

// ─── normalizeBlockTags ───────────────────────────────────────────────────────

describe('normalizeBlockTags()', () => {
  it('leaves a standalone block tag unchanged', () => {
    const src = '<% if $Cond %>';
    assert.strictEqual(normalizeBlockTags(src), src);
  });

  it('splits an inline block tag from surrounding content', () => {
    const src = '<p><% if $Cond %>yes<% end_if %></p>';
    const out = normalizeBlockTags(src);
    const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
    assert.ok(lines.some((l) => l === '<% if $Cond %>'), 'if on own line');
    assert.ok(lines.some((l) => l === '<% end_if %>'), 'end_if on own line');
    assert.ok(lines.some((l) => l === 'yes'), 'content on own line');
  });

  it('does not split block tags inside attribute values', () => {
    const src = '<div class="<% if $A %>active<% end_if %>">';
    const out = normalizeBlockTags(src);
    // Should remain on a single line because `<%` is preceded by `"`
    assert.strictEqual(out.split('\n').filter((l) => l.trim()).length, 1);
  });

  it('leaves include and require tags on their line', () => {
    const src = '<% include Header %>';
    assert.strictEqual(normalizeBlockTags(src), src);
  });
});

// ─── applySSIndentation ───────────────────────────────────────────────────────

describe('applySSIndentation()', () => {
  const I = '    '; // 4-space indent string

  it('does not change source with no SS blocks', () => {
    const src = '<div>\n    <p>Hello</p>\n</div>';
    assert.strictEqual(applySSIndentation(src, I), src);
  });

  it('indents content inside a simple if block', () => {
    const src = [
      '<% if $Cond %>',
      '<p>yes</p>',
      '<% end_if %>',
    ].join('\n');

    const out = applySSIndentation(src, I);
    const lines = out.split('\n');
    assert.ok(lines[0].startsWith('<% if'), 'opener at col 0');
    assert.ok(lines[1].startsWith('    <p>'), 'content indented 1×');
    assert.ok(lines[2].startsWith('<% end_if'), 'closer at col 0');
  });

  it('aligns else_if / else with the opening if', () => {
    const src = [
      '<% if $A %>',
      '<p>A</p>',
      '<% else_if $B %>',
      '<p>B</p>',
      '<% else %>',
      '<p>other</p>',
      '<% end_if %>',
    ].join('\n');

    const out = applySSIndentation(src, I);
    const lines = out.split('\n');
    assert.ok(lines[0].match(/^<% if/), 'if at depth 0');
    assert.ok(lines[2].match(/^<% else_if/), 'else_if at depth 0');
    assert.ok(lines[4].match(/^<% else/), 'else at depth 0');
    assert.ok(lines[6].match(/^<% end_if/), 'end_if at depth 0');
    // Content lines should be indented.
    assert.ok(lines[1].startsWith('    '), 'content after if indented');
    assert.ok(lines[3].startsWith('    '), 'content after else_if indented');
    assert.ok(lines[5].startsWith('    '), 'content after else indented');
  });

  it('handles nested SS blocks', () => {
    const src = [
      '<% if $IsAdmin %>',
      '<% loop $Items %>',
      '<p>$Name</p>',
      '<% end_loop %>',
      '<% end_if %>',
    ].join('\n');

    const out = applySSIndentation(src, I);
    const lines = out.split('\n');
    assert.ok(lines[0].match(/^<% if/), 'if at depth 0');
    assert.ok(lines[1].match(/^ {4}<% loop/), 'loop at depth 1');
    assert.ok(lines[2].match(/^ {8}<p>/), 'content at depth 2');
    assert.ok(lines[3].match(/^ {4}<% end_loop/), 'end_loop at depth 1');
    assert.ok(lines[4].match(/^<% end_if/), 'end_if at depth 0');
  });

  it('preserves existing HTML indentation', () => {
    const src = [
      '<div>',
      '    <% if $Cond %>',
      '    <p>content</p>',
      '    <% end_if %>',
      '</div>',
    ].join('\n');

    const out = applySSIndentation(src, I);
    const lines = out.split('\n');
    assert.ok(lines[0] === '<div>', 'div unchanged');
    assert.ok(lines[1].match(/^ {4}<% if/), 'if at HTML depth 1');
    assert.ok(lines[2].match(/^ {8}<p>/), 'content at HTML 1 + SS 1');
    assert.ok(lines[3].match(/^ {4}<% end_if/), 'end_if at HTML depth 1');
    assert.ok(lines[4] === '</div>', 'close div unchanged');
  });

  it('handles with / end_with blocks', () => {
    const src = '<% with $Author %>\n<p>$Name</p>\n<% end_with %>';
    const out = applySSIndentation(src, I);
    assert.ok(out.split('\n')[1].match(/^ {4}<p>/), 'content indented inside with');
  });

  it('does not leak html indentation across conditional wrapper blocks', () => {
    const src = [
      '<% if $IncludeFormTag %>',
      '<form $AttributesHTML>',
      '<% end_if %>',
      '<fieldset>',
      '<p>Hello</p>',
      '</fieldset>',
      '<% if $IncludeFormTag %>',
      '</form>',
      '<% end_if %>',
    ].join('\n');

    const out = applySSIndentation(src, I);
    assert.strictEqual(
      out,
      [
        '<% if $IncludeFormTag %>',
        '    <form $AttributesHTML>',
        '<% end_if %>',
        '<fieldset>',
        '    <p>Hello</p>',
        '</fieldset>',
        '<% if $IncludeFormTag %>',
        '    </form>',
        '<% end_if %>',
      ].join('\n')
    );
  });
});

// ─── Full pipeline (format) ───────────────────────────────────────────────────

describe('format() - full pipeline', () => {
  it('formats a minimal HTML document', () => {
    const src = '<html><body><p>Hello</p></body></html>';
    const out = fmt(src);
    assert.ok(out.includes('<html>'), 'html tag present');
    assert.ok(out.includes('<body>'), 'body tag present');
    assert.ok(out.includes('<p>Hello</p>'), 'paragraph present');
  });

  it('preserves SS variables in text nodes', () => {
    const src = '<p>$Title</p>';
    const out = fmt(src);
    assert.ok(out.includes('$Title'), '$Title preserved');
  });

  it('preserves SS variables in attribute values', () => {
    const src = '<a href="$Link">$Title</a>';
    const out = fmt(src);
    assert.ok(out.includes('href="$Link"'), 'attribute variable preserved');
    assert.ok(out.includes('>$Title<'), 'text variable preserved');
  });

  it('preserves SS block tags', () => {
    const src = '<% if $IsAdmin %><p>Admin</p><% end_if %>';
    const out = fmt(src);
    assert.ok(out.includes('<% if $IsAdmin %>'), 'if tag preserved');
    assert.ok(out.includes('<% end_if %>'), 'end_if tag preserved');
  });

  it('preserves SS template comments', () => {
    const src = '<%-- This is a comment --%>\n<p>Hello</p>';
    const out = fmt(src);
    assert.ok(out.includes('<%-- This is a comment --%>'), 'comment preserved');
  });

  it('preserves multiline SS template comments', () => {
    const src = '<%--\n  Multi\n  line\n--%>\n<p>Hello</p>';
    const out = fmt(src);
    assert.ok(out.includes('<%--'), 'comment begin preserved');
    assert.ok(out.includes('--%>'), 'comment end preserved');
  });

  it('preserves include directives', () => {
    const src = '<% include Includes/Header %>';
    const out = fmt(src);
    assert.ok(out.includes('<% include Includes/Header %>'), 'include preserved');
  });

  it('preserves require directives', () => {
    const src = '<% require css("some/file.css") %>';
    const out = fmt(src);
    assert.ok(out.includes('<% require css("some/file.css") %>'), 'require preserved');
  });

  it('preserves chained variable access', () => {
    const src = '<p>$Content.FirstParagraph</p>';
    const out = fmt(src);
    assert.ok(out.includes('$Content.FirstParagraph'), 'chained access preserved');
  });

  it('preserves method call with argument', () => {
    const src = '<p>$Date.Format("d/m/Y")</p>';
    const out = fmt(src);
    assert.ok(out.includes('$Date.Format("d/m/Y")'), 'method call preserved');
  });

  it('indents nested if/loop blocks', () => {
    const src = [
      '<div>',
      '<% if $IsAdmin %>',
      '<% loop $Items %>',
      '<p>$Name</p>',
      '<% end_loop %>',
      '<% end_if %>',
      '</div>',
    ].join('\n');

    const out = fmt(src);
    // The <p> should be indented more than the loop tag.
    const pIndex = out.indexOf('<p>$Name</p>');
    const loopIndex = out.indexOf('<% loop');
    const pIndent = out.slice(out.lastIndexOf('\n', pIndex) + 1, pIndex).length;
    const loopIndent = out.slice(out.lastIndexOf('\n', loopIndex) + 1, loopIndex).length;
    assert.ok(pIndent > loopIndent, '<p> should be indented more than <% loop %>');
  });

  it('handles else blocks', () => {
    const src =
      '<% if $A %><p>A</p><% else %><p>B</p><% end_if %>';
    const out = fmt(src);
    assert.ok(out.includes('<% if $A %>'), 'if preserved');
    assert.ok(out.includes('<% else %>'), 'else preserved');
    assert.ok(out.includes('<% end_if %>'), 'end_if preserved');
    assert.ok(out.includes('<p>A</p>'), 'if-branch content preserved');
    assert.ok(out.includes('<p>B</p>'), 'else-branch content preserved');
  });

  it('handles the with block', () => {
    const src = '<% with $Author %><p>$Name</p><% end_with %>';
    const out = fmt(src);
    assert.ok(out.includes('<% with $Author %>'), 'with preserved');
    assert.ok(out.includes('<% end_with %>'), 'end_with preserved');
  });

  it('handles boolean conditions with operators', () => {
    const src = '<% if $A == $B and not $C %><p>ok</p><% end_if %>';
    const out = fmt(src);
    assert.ok(out.includes('<% if $A == $B and not $C %>'), 'condition preserved');
  });
});

// ─── Idempotency ─────────────────────────────────────────────────────────────

describe('format() - idempotency', () => {
  function assertIdempotent(label: string, src: string): void {
    it(label, () => {
      const once = fmt(src);
      const twice = fmt(once);
      assert.strictEqual(twice, once, 'Formatting twice should equal formatting once');
    });
  }

  assertIdempotent(
    'simple HTML is idempotent',
    '<html><body><p>Hello</p></body></html>'
  );

  assertIdempotent(
    'if block is idempotent',
    '<% if $Cond %><p>yes</p><% else %><p>no</p><% end_if %>'
  );

  assertIdempotent(
    'nested blocks are idempotent',
    '<div>\n<% if $A %>\n<% loop $Items %>\n<p>$Name</p>\n<% end_loop %>\n<% end_if %>\n</div>'
  );

  assertIdempotent(
    'template with include is idempotent',
    '<%-- top --%>\n<% include Header %>\n<main>$Content</main>'
  );

  assertIdempotent(
    'template with require is idempotent',
    '<% require css("theme/main.css") %>\n<div>$Body</div>'
  );

  assertIdempotent(
    'variables in attributes are idempotent',
    '<a href="$Link" class="$ClassName $ExtraClass">$Title</a>'
  );

  assertIdempotent(
    'complex real-world template is idempotent',
    [
      '<%-- Page layout --%>',
      '<html>',
      '<head>',
      '<% require css("themes/default.css") %>',
      '<title>$Title | $SiteConfig.Title</title>',
      '</head>',
      '<body>',
      '<% include Includes/Header %>',
      '<main>',
      '<% if $Content %>',
      '<article>$Content</article>',
      '<% end_if %>',
      '<% loop $Items %>',
      '<div class="$ClassName">',
      '<h2><a href="$Link">$Title</a></h2>',
      '<p>$Description.LimitCharacters(150)</p>',
      '</div>',
      '<% end_loop %>',
      '</main>',
      '<% include Includes/Footer %>',
      '</body>',
      '</html>',
    ].join('\n')
  );
});

// ─── Malformed / partial templates ───────────────────────────────────────────

describe('format() - malformed / partial templates', () => {
  it('does not throw on unclosed SS block tag', () => {
    const src = '<p><% if $Cond</p>';
    assert.doesNotThrow(() => fmt(src));
  });

  it('does not throw on unmatched end_if', () => {
    const src = '<p>text</p>\n<% end_if %>';
    assert.doesNotThrow(() => fmt(src));
  });

  it('does not throw on empty source', () => {
    assert.doesNotThrow(() => fmt(''));
  });

  it('preserves partial SS variable expressions', () => {
    // A lone $ with no identifier should not be eaten.
    const src = '<p>Price: $5.00</p>';
    const out = fmt(src);
    // $5 is not a valid SS identifier (starts with digit) - it should pass through.
    assert.ok(out.includes('$5.00') || out.includes('$5'), 'dollar amount preserved');
  });

  it('formats snippet templates without indenting the entire remainder under a conditional tag', () => {
    const src = [
      '<% if $IncludeFormTag %>',
      '<form $AttributesHTML>',
      '<% end_if %>',
      '<% if $Message %>',
      '<p id="{$FormName}_error" class="message $MessageType">$Message</p>',
      '<% else %>',
      '<p id="{$FormName}_error" class="message $MessageType" style="display: none"></p>',
      '<% end_if %>',
      '',
      '<fieldset>',
      '<% if $Legend %><legend>$Legend</legend><% end_if %>',
      '<% loop $Fields %>',
      '$FieldHolder',
      '<% end_loop %>',
      '<div class="clear"><!-- --></div>',
      '</fieldset>',
      '',
      '<% if $IncludeFormTag %>',
      '</form>',
      '<% end_if %>',
    ].join('\n');

    assert.strictEqual(
      fmt(src),
      [
        '<% if $IncludeFormTag %>',
        '    <form $AttributesHTML>',
        '<% end_if %>',
        '<% if $Message %>',
        '    <p id="{$FormName}_error" class="message $MessageType">$Message</p>',
        '<% else %>',
        '    <p id="{$FormName}_error" class="message $MessageType" style="display: none"></p>',
        '<% end_if %>',
        '',
        '<fieldset>',
        '    <% if $Legend %>',
        '        <legend>$Legend</legend>',
        '    <% end_if %>',
        '    <% loop $Fields %>',
        '        $FieldHolder',
        '    <% end_loop %>',
        '    <div class="clear"><!-- --></div>',
        '</fieldset>',
        '',
        '<% if $IncludeFormTag %>',
        '    </form>',
        '<% end_if %>',
      ].join('\n')
    );
  });
});
