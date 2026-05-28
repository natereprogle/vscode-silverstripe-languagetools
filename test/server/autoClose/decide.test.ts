/**
 * decide.test.ts — auto-close decision tests.
 */

import * as assert from 'assert';
import {
  getAutoCloseInsertion,
  resolveAutoCloseSetting,
  isSelectionAtInsertion,
} from '../../../src/server/features/autoClose/decideAutoClose';

describe('autoClose.decideAutoClose', () => {
  it('inserts SS closer when typing `>` after `<% if $A %>`', () => {
    const source = '<% if $A %>';
    const result = getAutoCloseInsertion(source, source.length);
    assert.ok(result);
    assert.strictEqual(result.kind, 'silverstripe');
    assert.strictEqual(result.snippet, '$0<% end_if %>');
  });

  it('inserts SS closer for uncached opener', () => {
    const source = '<% uncached %>';
    const result = getAutoCloseInsertion(source, source.length);
    assert.ok(result);
    assert.strictEqual(result.kind, 'silverstripe');
    assert.strictEqual(result.snippet, '$0<% end_uncached %>');
  });

  it('inserts HTML closer for ordinary tags', () => {
    const source = '<div>';
    const result = getAutoCloseInsertion(source, source.length);
    assert.ok(result);
    assert.strictEqual(result.kind, 'html');
    assert.strictEqual(result.snippet, '$0</div>');
  });

  it('skips void elements', () => {
    const result = getAutoCloseInsertion('<br>', 4);
    assert.strictEqual(result, undefined);
  });

  it('skips when an existing HTML closer is already present', () => {
    const source = '<div></div>';
    const result = getAutoCloseInsertion(source, 5);
    assert.strictEqual(result, undefined);
  });

  it('honours disabled settings', () => {
    const result = getAutoCloseInsertion('<% if $A %>', 11, {
      html: false,
      silverstripe: false,
    });
    assert.strictEqual(result, undefined);
  });

  it('resolveAutoCloseSetting handles enabled/disabled/inherit', () => {
    assert.strictEqual(resolveAutoCloseSetting('enabled', false), true);
    assert.strictEqual(resolveAutoCloseSetting('disabled', true), false);
    assert.strictEqual(resolveAutoCloseSetting('inherit', true), true);
    assert.strictEqual(resolveAutoCloseSetting(undefined, false), false);
  });

  it('isSelectionAtInsertion checks bounds inclusively', () => {
    assert.strictEqual(isSelectionAtInsertion(10, 5, 11), true);
    assert.strictEqual(isSelectionAtInsertion(4, 5, 11), false);
    assert.strictEqual(isSelectionAtInsertion(12, 5, 11), false);
  });
});
