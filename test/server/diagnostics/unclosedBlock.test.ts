/**
 * unclosedBlock.test.ts
 *
 * Pure-logic tests for `detectUnclosedBlocks`.  Includes Bug A regression
 * coverage: `<% uncached %>…<% end_uncached %>` must NOT be reported as
 * unclosed (the original regex was missing `end_uncached`).
 */

import * as assert from 'assert';
import {
  detectUnclosedBlocks,
  CODE_UNCLOSED_BLOCK,
} from '../../../src/server/features/diagnostics/rules/unclosedBlockRule';
import { buildIgnoreMapFromSource } from '../../../src/server/features/diagnostics/rules/ignoreDirectives';

describe('unclosedBlockRule.detectUnclosedBlocks()', () => {
  it('returns empty for balanced if/end_if', () => {
    assert.deepStrictEqual(
      detectUnclosedBlocks('<% if $Cond %><p>Yes</p><% end_if %>'),
      []
    );
  });

  it('returns empty for balanced loop/end_loop', () => {
    assert.deepStrictEqual(
      detectUnclosedBlocks('<% loop $Items %><p>$Item</p><% end_loop %>'),
      []
    );
  });

  it('returns empty for balanced with/end_with', () => {
    assert.deepStrictEqual(
      detectUnclosedBlocks('<% with $Page %><p>$Title</p><% end_with %>'),
      []
    );
  });

  it('returns empty for balanced cached/end_cached', () => {
    assert.deepStrictEqual(
      detectUnclosedBlocks('<% cached $Key %><p>X</p><% end_cached %>'),
      []
    );
  });

  // ─── Bug A regression: end_uncached pairs ────────────────────────────────
  it('returns empty for balanced uncached/end_uncached (BUG A REGRESSION)', () => {
    const src = '<% uncached %><p>Bypass cache</p><% end_uncached %>';
    assert.deepStrictEqual(
      detectUnclosedBlocks(src),
      [],
      'A correctly-paired uncached block must not be flagged as unclosed.'
    );
  });

  it('detects unclosed uncached when end_uncached is missing', () => {
    const src = '<% uncached %><p>Bypass cache</p>';
    const issues = detectUnclosedBlocks(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'uncached');
    assert.strictEqual(issues[0].isOrphan, false);
  });

  it('detects an orphan end_uncached', () => {
    const issues = detectUnclosedBlocks('<p>hi</p><% end_uncached %>');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'uncached');
    assert.strictEqual(issues[0].isOrphan, true);
  });

  // ─── General behaviour ───────────────────────────────────────────────────
  it('detects an unclosed if', () => {
    const issues = detectUnclosedBlocks('<% if $Cond %><p>Yes</p>');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'if');
    assert.strictEqual(issues[0].isOrphan, false);
  });

  it('detects orphan end_if', () => {
    const issues = detectUnclosedBlocks('<p>Hi</p><% end_if %>');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'if');
    assert.strictEqual(issues[0].isOrphan, true);
  });

  it('detects nested unclosed blocks', () => {
    const issues = detectUnclosedBlocks('<% if $A %><% loop $Items %><p>$Item</p>');
    assert.strictEqual(issues.length, 2);
    const keywords = issues.map((i) => i.keyword).sort();
    assert.deepStrictEqual(keywords, ['if', 'loop']);
  });

  it('handles else inside an if without reporting', () => {
    assert.deepStrictEqual(
      detectUnclosedBlocks('<% if $C %>X<% else %>Y<% end_if %>'),
      []
    );
  });

  it('handles else_if inside an if without reporting', () => {
    assert.deepStrictEqual(
      detectUnclosedBlocks('<% if $A %>A<% else_if $B %>B<% else %>C<% end_if %>'),
      []
    );
  });

  it('reports correct line numbers across newlines', () => {
    const issues = detectUnclosedBlocks('line0\n<% if $Cond %>\nline2');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].line, 1);
  });

  // ─── Comment & embedded-host masking ────────────────────────────────────
  it('ignores block tags inside SS template comments', () => {
    assert.deepStrictEqual(
      detectUnclosedBlocks('<%-- <% if $X %>commented<% end_if %> --%>'),
      []
    );
  });

  it('ignores block tags inside HTML comments', () => {
    assert.deepStrictEqual(
      detectUnclosedBlocks('<!-- <% if $X %>commented<% end_if %> -->'),
      []
    );
  });

  it('ignores block-tag-looking text inside <script> string literals', () => {
    const src = [
      '<% if $X %>',
      '  <script>',
      '    var s = "<% end_if %>";',
      '    var t = "<% if $Y %>";',
      '  </script>',
      '<% end_if %>',
    ].join('\n');
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  it('ignores block-tag-looking text inside <style> blocks', () => {
    const src = [
      '<% if $X %>',
      '  <style>',
      '    /* <% end_if %> */',
      '    a { content: "<% loop %>"; }',
      '  </style>',
      '<% end_if %>',
    ].join('\n');
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  // ─── Ignore-map suppression ──────────────────────────────────────────────
  it('respects file-level ignore directive', () => {
    const map = buildIgnoreMapFromSource(
      '<%-- silverstripe-ignore file --%>\n<% if $X %>'
    );
    assert.deepStrictEqual(
      detectUnclosedBlocks('<% if $X %>', map),
      []
    );
  });

  it('respects next-line ignore for unclosed open tag', () => {
    const map = {
      fileIgnore: false,
      nextLineIgnores: new Set<number>([0]),
      disableRanges: [] as [number, number][],
    };
    const issues = detectUnclosedBlocks('<% if $X %>', map);
    assert.deepStrictEqual(issues, []);
  });

  it('CODE_UNCLOSED_BLOCK constant is SS_E001', () => {
    assert.strictEqual(CODE_UNCLOSED_BLOCK, 'SS_E001');
  });
});
