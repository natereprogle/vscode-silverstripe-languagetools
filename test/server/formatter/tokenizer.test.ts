/**
 * tokenizer.test.ts
 *
 * The tokenizer's contract changed in the Bug-B-v2 fix: SS tokens are
 * now handled by js-beautify's `erb` templating mode (see
 * `htmlFormatter.ts`) and the protect step is a no-op.  These tests
 * pin that contract down so it can't regress silently.
 */

import * as assert from 'assert';
import {
  protect,
  restore,
  isFullyRestored,
} from '../../../src/server/features/formatter/tokenizer';

describe('formatter.tokenizer', () => {
  it('protect() returns the source unchanged and an empty restore map', () => {
    const original = '<% if $A %><p>$Name</p><% end_if %>';
    const { protected: out, restoreMap } = protect(original);
    assert.strictEqual(out, original);
    assert.strictEqual(restoreMap.size, 0);
  });

  it('protect() leaves SS comments in place too', () => {
    const original = '<%-- hello --%>';
    const { protected: out, restoreMap } = protect(original);
    assert.strictEqual(out, original);
    assert.strictEqual(restoreMap.size, 0);
  });

  it('restore() is a no-op when the restore map is empty', () => {
    const original = '<p>$Title</p>';
    assert.strictEqual(restore(original, new Map()), original);
  });

  it('restore() still understands legacy placeholders (back-compat)', () => {
    // A caller that hands us legacy placeholders + a populated map still
    // gets the correct restoration.  Useful for any external consumer
    // that may still be building maps the old way.
    const legacyMap = new Map<string, string>([
      ['__SSBLK_0__', '<% if $X %>'],
      ['__SSCMT_0__', '<%-- legacy comment --%>'],
      ['__SSVAR_0__', '$Title'],
    ]);
    const input = '<!-- __SSBLK_0__ --><!-- __SSCMT_0__ --><p>__SSVAR_0__</p>';
    const out = restore(input, legacyMap);
    assert.strictEqual(
      out,
      '<% if $X %><%-- legacy comment --%><p>$Title</p>'
    );
  });

  it('protect()/restore() roundtrip is identity', () => {
    const original = '<% if $A %><p>$Name</p><% end_if %>';
    const { protected: out, restoreMap } = protect(original);
    assert.strictEqual(restore(out, restoreMap), original);
    assert.strictEqual(isFullyRestored(restore(out, restoreMap)), true);
  });
});
