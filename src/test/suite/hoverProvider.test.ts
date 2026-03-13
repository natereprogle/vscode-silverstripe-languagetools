import * as assert from 'assert';
import { getEmbeddedHoverLanguage } from '../../providers/embeddedHover';

describe('Hover provider', () => {
  it('delegates html regions to the html hover provider', () => {
    assert.deepStrictEqual(getEmbeddedHoverLanguage('html'), {
      extension: '.html',
      languageId: 'html',
      mode: 'html',
    });
  });

  it('delegates css and javascript regions to their native hover providers', () => {
    assert.deepStrictEqual(getEmbeddedHoverLanguage('css'), {
      extension: '.css',
      languageId: 'css',
      mode: 'css',
    });
    assert.deepStrictEqual(getEmbeddedHoverLanguage('javascript'), {
      extension: '.js',
      languageId: 'javascript',
      mode: 'javascript',
    });
  });

  it('does not delegate SilverStripe-only regions', () => {
    assert.strictEqual(getEmbeddedHoverLanguage('silverstripe'), undefined);
    assert.strictEqual(getEmbeddedHoverLanguage('silverstripe-comment'), undefined);
  });
});
