/**
 * missingDollar.test.ts — pure-logic tests for SS_W001.
 */

import * as assert from 'assert';
import {
  detectBareVariables,
  CODE_MISSING_DOLLAR,
} from '../../../src/server/features/diagnostics/rules/missingDollarRule';

describe('missingDollarRule.detectBareVariables()', () => {
  it('returns empty when every variable has $', () => {
    assert.deepStrictEqual(
      detectBareVariables('<% if $Title %><p>Yes</p><% end_if %>'),
      []
    );
  });

  it('returns empty when no variables exist', () => {
    assert.deepStrictEqual(detectBareVariables('<p>Hi</p>'), []);
  });

  it('detects a bare identifier inside if', () => {
    const issues = detectBareVariables('<% if Foo %>x<% end_if %>');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].name, 'Foo');
  });

  it('detects bare identifier inside loop', () => {
    const issues = detectBareVariables('<% loop Items %>x<% end_loop %>');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].name, 'Items');
  });

  it('ignores tags inside comments', () => {
    assert.deepStrictEqual(
      detectBareVariables('<%-- <% if Foo %> --%>'),
      []
    );
  });

  it('CODE_MISSING_DOLLAR is SS_W001', () => {
    assert.strictEqual(CODE_MISSING_DOLLAR, 'SS_W001');
  });
});
