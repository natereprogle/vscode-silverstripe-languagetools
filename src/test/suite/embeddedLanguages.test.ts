import * as assert from 'assert';
import {
  buildVirtualDocumentContent,
  getLanguageModeAtOffset,
  getSilverStripeBlockPrefix,
} from '../../embedded/regions';

describe('Embedded language regions', () => {
  it('detects html outside embedded regions', () => {
    const source = '<div class="hero">Hello</div>';
    const offset = source.indexOf('class');

    assert.strictEqual(getLanguageModeAtOffset(source, offset), 'html');
  });

  it('detects css inside a style tag', () => {
    const source = '<style>\n.hero { color: red; }\n</style>';
    const offset = source.indexOf('color');

    assert.strictEqual(getLanguageModeAtOffset(source, offset), 'css');
  });

  it('detects javascript inside a script tag', () => {
    const source = '<script>\nconst title = "Hello";\n</script>';
    const offset = source.indexOf('title');

    assert.strictEqual(getLanguageModeAtOffset(source, offset), 'javascript');
  });

  it('detects an incomplete SilverStripe block as SilverStripe', () => {
    const source = '<div>\n  <% if $IsActive\n</div>';
    const offset = source.indexOf('if') + 2;

    assert.strictEqual(getLanguageModeAtOffset(source, offset), 'silverstripe');
  });

  it('detects SilverStripe comments separately', () => {
    const source = '<%-- comment --%>\n<div>Body</div>';
    const offset = source.indexOf('comment');

    assert.strictEqual(
      getLanguageModeAtOffset(source, offset),
      'silverstripe-comment'
    );
  });

  it('prefers SilverStripe inside script content when a block tag starts', () => {
    const source = '<script>\nconst value = "<% if $Enabled %>";\n</script>';
    const offset = source.indexOf('if') + 2;

    assert.strictEqual(getLanguageModeAtOffset(source, offset), 'silverstripe');
  });
});

describe('Embedded virtual documents', () => {
  it('masks SilverStripe blocks in html virtual content', () => {
    const source = '<div><% if $Enabled %>Hello<% end_if %></div>';
    const html = buildVirtualDocumentContent(source, 'html');

    assert.ok(!html.includes('<% if $Enabled %>'));
    assert.ok(html.includes('<div>'));
    assert.strictEqual(html.length, source.length);
  });

  it('preserves html tag offsets after masking SilverStripe blocks', () => {
    const source = '<% if $Enabled %><p class="lead">Hello</p><% end_if %>';
    const html = buildVirtualDocumentContent(source, 'html');
    const tagOffset = source.indexOf('<p class="lead">');

    assert.strictEqual(
      html.slice(tagOffset, tagOffset + '<p class="lead">'.length),
      '<p class="lead">'
    );
  });

  it('keeps only style contents in css virtual content', () => {
    const source = '<style>\n.hero { color: red; }\n</style>\n<div>Body</div>';
    const css = buildVirtualDocumentContent(source, 'css');

    assert.ok(css.includes('.hero { color: red; }'));
    assert.ok(!css.includes('<div>Body</div>'));
    assert.strictEqual(css.length, source.length);
  });

  it('keeps only script contents in javascript virtual content', () => {
    const source = '<script>\nconst count = 1;\n</script>\n<style>.hero{}</style>';
    const javascript = buildVirtualDocumentContent(source, 'javascript');

    assert.ok(javascript.includes('const count = 1;'));
    assert.ok(!javascript.includes('.hero{}'));
    assert.strictEqual(javascript.length, source.length);
  });
});

describe('SilverStripe block prefix detection', () => {
  it('returns the current tag prefix for completion filtering', () => {
    const source = '<% else_i';

    assert.strictEqual(getSilverStripeBlockPrefix(source, source.length), '<% else_i');
  });

  it('returns undefined outside SilverStripe blocks', () => {
    const source = '<div>Hello</div>';

    assert.strictEqual(getSilverStripeBlockPrefix(source, source.length), undefined);
  });
});
