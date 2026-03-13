import * as assert from 'assert';
import {
  getAutoCloseInsertion,
  isSelectionAtInsertion,
  resolveAutoCloseSetting,
} from '../../providers/autoCloseTags';

describe('Auto-close tags', () => {
  it('auto-closes a normal html element', () => {
    const source = '<div>';
    const insertion = getAutoCloseInsertion(source, source.length);

    assert.ok(insertion);
    assert.strictEqual(insertion?.snippet, '$0</div>');
  });

  it('does not auto-close a void html element', () => {
    const source = '<input>';

    assert.strictEqual(getAutoCloseInsertion(source, source.length), undefined);
  });

  it('does not auto-close when a closing html tag already follows', () => {
    const source = '<div></div>';

    assert.strictEqual(getAutoCloseInsertion(source, 5), undefined);
  });

  it('does not auto-close html when inside a silverstripe tag', () => {
    const source = '<% if $ShowLink >';

    assert.strictEqual(getAutoCloseInsertion(source, source.length), undefined);
  });

  it('auto-closes a SilverStripe if block', () => {
    const source = '<% if $Condition %>';
    const insertion = getAutoCloseInsertion(source, source.length);

    assert.ok(insertion);
    assert.strictEqual(insertion?.snippet, '$0<% end_if %>');
  });

  it('auto-closes a SilverStripe loop block', () => {
    const source = '<% loop $Items %>';
    const insertion = getAutoCloseInsertion(source, source.length);

    assert.ok(insertion);
    assert.strictEqual(insertion?.snippet, '$0<% end_loop %>');
  });

  it('does not auto-close SilverStripe inline directives', () => {
    const source = '<% include Header %>';

    assert.strictEqual(getAutoCloseInsertion(source, source.length), undefined);
  });

  it('does not auto-close when a SilverStripe closer already follows', () => {
    const source = '<% if $Condition %><% end_if %>';

    assert.strictEqual(getAutoCloseInsertion(source, '<% if $Condition %>'.length), undefined);
  });

  it('respects disabled html auto-close settings', () => {
    const source = '<div>';

    assert.strictEqual(
      getAutoCloseInsertion(source, source.length, {
        html: false,
        silverstripe: true,
      }),
      undefined
    );
  });

  it('respects disabled SilverStripe auto-close settings', () => {
    const source = '<% if $Condition %>';

    assert.strictEqual(
      getAutoCloseInsertion(source, source.length, {
        html: true,
        silverstripe: false,
      }),
      undefined
    );
  });

  it('inherits the parent setting when "inherit" is used', () => {
    assert.strictEqual(resolveAutoCloseSetting('inherit', true), true);
    assert.strictEqual(resolveAutoCloseSetting('inherit', false), false);
  });

  it('allows explicit auto-close setting overrides', () => {
    assert.strictEqual(resolveAutoCloseSetting('enabled', false), true);
    assert.strictEqual(resolveAutoCloseSetting('disabled', true), false);
  });

  it('accepts a selection that is still at the insertion start', () => {
    assert.strictEqual(isSelectionAtInsertion(10, 10, 11), true);
  });

  it('rejects a selection outside the inserted range', () => {
    assert.strictEqual(isSelectionAtInsertion(9, 10, 11), false);
  });
});
