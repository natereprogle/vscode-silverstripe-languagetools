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

  it('accepts literals and conditional cache blocks', () => {
    const source = '<% if true %><% end_if %><% cached if $A %><% end_cached %><% cached unless $A %><% end_cached %>';
    assert.deepStrictEqual(detectBareVariables(source), []);
  });

  it('checks every part of a condition', () => {
    /**
     * The names reported in a template.
     *
     * @param {string} source - Template source.
     * @returns {string[]} One for each issue.
     */
    const names = (source: string) => detectBareVariables(source).map((i) => i.name);
    assert.deepStrictEqual(names('<% if Foo && not Bar || $Baz && Qux.Count %>'), ['Foo', 'Bar', 'Qux']);
    assert.deepStrictEqual(names('<% else_if $A && B %>'), ['B']);
  });

  it('leaves the right side of a comparison alone, as it is a string', () => {
    const source = '<% if $Status == Draft && $Type != Page %><% end_if %>';
    assert.deepStrictEqual(detectBareVariables(source), []);
  });

  it('ignores operators inside strings', () => {
    assert.deepStrictEqual(detectBareVariables(`<% if $A == "x && Foo" || $B == 'y || Bar' %>`), []);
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
