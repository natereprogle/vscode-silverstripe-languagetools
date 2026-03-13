/**
 * tokenizer.test.ts
 *
 * Unit tests for the tokenizer protect / restore pipeline.
 * These tests run with plain Mocha (no VS Code environment required).
 */

import * as assert from 'assert';
import { protect, restore, isFullyRestored } from '../../formatter/tokenizer';

describe('Tokenizer - protect()', () => {
  it('should replace a simple SS variable with a placeholder', () => {
    const { protected: p, restoreMap } = protect('<p>$Title</p>');
    assert.ok(!p.includes('$Title'), 'Variable should be replaced');
    assert.ok(p.includes('__SSVAR_'), 'Placeholder should be present');
    assert.strictEqual(restoreMap.size, 1);
  });

  it('should replace an SS comment with an HTML comment placeholder', () => {
    const { protected: p, restoreMap } = protect('<%-- a comment --%>');
    assert.ok(!p.includes('<%--'), 'SS comment begin should be replaced');
    assert.ok(p.includes('<!-- __SSCMT_'), 'HTML comment placeholder present');
    assert.strictEqual(restoreMap.size, 1);
  });

  it('should replace an SS block tag with an HTML comment placeholder', () => {
    const { protected: p, restoreMap } = protect('<% if $Cond %>');
    assert.ok(!p.includes('<%'), 'SS block tag should be replaced');
    assert.ok(p.includes('<!-- __SSBLK_'), 'Block placeholder present');
    assert.strictEqual(restoreMap.size, 1);
  });

  it('should handle multiple tokens in sequence', () => {
    const src = '<% if $IsAdmin %>$Name<%-- remark --%><% end_if %>';
    const { protected: p, restoreMap } = protect(src);
    assert.strictEqual(restoreMap.size, 4, 'Four tokens (block, var, comment, block)');
    assert.ok(!p.includes('$'), 'No dollar sign in protected output');
    assert.ok(!p.includes('<%'), 'No SS tags in protected output');
  });

  it('should preserve variable with chained property access', () => {
    const { protected: p, restoreMap } = protect('$Content.FirstParagraph');
    const keys = [...restoreMap.keys()];
    assert.strictEqual(keys.length, 1);
    assert.ok(p.includes('__SSVAR_'), 'Protected output should contain variable placeholder');
    assert.strictEqual(restoreMap.get(keys[0]), '$Content.FirstParagraph');
  });

  it('should preserve variable with method call arguments', () => {
    const { protected: p, restoreMap } = protect('$Date.Format("d/m/Y")');
    const keys = [...restoreMap.keys()];
    assert.strictEqual(keys.length, 1);
    assert.ok(p.includes('__SSVAR_'), 'Protected output should contain variable placeholder');
    assert.strictEqual(restoreMap.get(keys[0]), '$Date.Format("d/m/Y")');
  });

  it('should handle $Up.Title and $Top.Title scope variables', () => {
    const { restoreMap } = protect('$Up.Title and $Top.Title');
    const vals = [...restoreMap.values()];
    assert.ok(vals.includes('$Up.Title'));
    assert.ok(vals.includes('$Top.Title'));
  });

  it('should not replace $ inside a string that is already protected (no cross-contamination)', () => {
    // Two separate variables on the same line.
    const { protected: p, restoreMap } = protect('<p class="$Class">$Name</p>');
    assert.strictEqual(restoreMap.size, 2, 'Two distinct variables');
    assert.ok(!p.includes('$Class'), '$Class replaced');
    assert.ok(!p.includes('$Name'), '$Name replaced');
  });

  it('should handle multiline SS comments', () => {
    const src = '<%--\n  This is a\n  multiline comment\n--%>';
    const { protected: p, restoreMap } = protect(src);
    assert.ok(!p.includes('<%--'));
    assert.ok(p.includes('<!-- __SSCMT_'));
    assert.strictEqual([...restoreMap.values()][0], src);
  });

  it('should handle empty source gracefully', () => {
    const { protected: p, restoreMap } = protect('');
    assert.strictEqual(p, '');
    assert.strictEqual(restoreMap.size, 0);
  });
});

describe('Tokenizer - restore()', () => {
  it('should be a perfect roundtrip for a simple variable', () => {
    const original = '<p>$Title</p>';
    const { protected: p, restoreMap } = protect(original);
    const restored = restore(p, restoreMap);
    assert.strictEqual(restored, original);
  });

  it('should be a perfect roundtrip for SS block tags', () => {
    const original = '<% if $Cond %><p>yes</p><% end_if %>';
    const { protected: p, restoreMap } = protect(original);
    const restored = restore(p, restoreMap);
    assert.strictEqual(restored, original);
  });

  it('should be a perfect roundtrip for an SS comment', () => {
    const original = '<%-- This is a comment --%>';
    const { protected: p, restoreMap } = protect(original);
    const restored = restore(p, restoreMap);
    assert.strictEqual(restored, original);
  });

  it('should be a perfect roundtrip for a complex template', () => {
    const original = [
      '<%-- Page template --%>',
      '<html>',
      '<body>',
      '<% if $CurrentMember %>',
      '<p>Welcome, $CurrentMember.Name!</p>',
      '<% else %>',
      '<p>Please log in.</p>',
      '<% end_if %>',
      '</body>',
      '</html>',
    ].join('\n');

    const { protected: p, restoreMap } = protect(original);
    const restored = restore(p, restoreMap);
    assert.strictEqual(restored, original);
  });

  it('should roundtrip include with arguments', () => {
    const original = '<% include Includes/Header Title=$PageTitle, Count=10 %>';
    const { protected: p, restoreMap } = protect(original);
    const restored = restore(p, restoreMap);
    assert.strictEqual(restored, original);
  });

  it('should report fully restored source', () => {
    const original = '<p>$Title</p><% if $Cond %>yes<% end_if %>';
    const { protected: p, restoreMap } = protect(original);
    assert.ok(!isFullyRestored(p), 'Protected source should not pass isFullyRestored');
    const restored = restore(p, restoreMap);
    assert.ok(isFullyRestored(restored), 'Restored source should pass isFullyRestored');
  });
});
