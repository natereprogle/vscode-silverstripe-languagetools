/**
 * regions.test.ts — embedded language region detection tests.
 */

import * as assert from 'assert';
import {
  buildVirtualDocumentContent,
  getLanguageModeAtOffset,
  getSilverStripeBlockPrefix,
} from '../../../src/server/util/embeddedRegions';

describe('embeddedRegions', () => {
  describe('getLanguageModeAtOffset()', () => {
    it('returns html in plain HTML context', () => {
      assert.strictEqual(getLanguageModeAtOffset('<p>x</p>', 3), 'html');
    });

    it('returns silverstripe inside a block tag', () => {
      const src = '<% if $A %>';
      assert.strictEqual(getLanguageModeAtOffset(src, 5), 'silverstripe');
    });

    it('returns silverstripe-comment inside a SS comment', () => {
      const src = '<%-- hi --%>';
      assert.strictEqual(getLanguageModeAtOffset(src, 6), 'silverstripe-comment');
    });

    it('returns css inside <style>', () => {
      const src = '<style>\na {}\n</style>';
      assert.strictEqual(getLanguageModeAtOffset(src, 10), 'css');
    });

    it('returns javascript inside <script>', () => {
      const src = '<script>\nvar a;\n</script>';
      assert.strictEqual(getLanguageModeAtOffset(src, 13), 'javascript');
    });
  });

  describe('buildVirtualDocumentContent()', () => {
    it('preserves length when masking SS tokens for html', () => {
      const src = '<% if $A %><p>x</p><% end_if %>';
      const out = buildVirtualDocumentContent(src, 'html');
      assert.strictEqual(out.length, src.length);
      // SS opener replaced with spaces, HTML content kept.
      assert.ok(out.includes('<p>x</p>'));
    });

    it('keeps CSS content inside <style>', () => {
      const src = '<style>\na {}\n</style>';
      const out = buildVirtualDocumentContent(src, 'css');
      assert.strictEqual(out.length, src.length);
      assert.ok(out.includes('a {}'));
    });

    it('keeps JS content inside <script>', () => {
      const src = '<script>\nvar a;\n</script>';
      const out = buildVirtualDocumentContent(src, 'javascript');
      assert.strictEqual(out.length, src.length);
      assert.ok(out.includes('var a;'));
    });
  });

  describe('getSilverStripeBlockPrefix()', () => {
    it('returns the partial block content', () => {
      const src = '<% if $Co';
      assert.strictEqual(getSilverStripeBlockPrefix(src, src.length), '<% if $Co');
    });

    it('returns undefined outside SS block', () => {
      assert.strictEqual(getSilverStripeBlockPrefix('<p>x', 3), undefined);
    });
  });
});
