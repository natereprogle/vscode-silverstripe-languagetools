/**
 * diagnosticsProvider.test.ts
 *
 * Unit tests for the SilverStripe diagnostics provider's pure functions:
 *   - buildIgnoreMapFromSource()   — parses ignore directives
 *   - isIgnored()                  — checks suppression state
 *   - detectUnclosedBlocks()       — SS_E001 block-balance checker
 *   - detectBareVariables()        — SS_W001 missing-$ checker
 *
 * All tests are pure (no VS Code runtime required).
 */

import * as assert from 'assert';
import {
  buildIgnoreMapFromSource,
  isIgnored,
  detectUnclosedBlocks,
  detectBareVariables,
  type IgnoreMap,
} from '../../providers/diagnosticsProvider';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function emptyIgnoreMap(): IgnoreMap {
  return { fileIgnore: false, nextLineIgnores: new Set(), disableRanges: [] };
}

// ─── buildIgnoreMapFromSource ─────────────────────────────────────────────────

describe('diagnosticsProvider - buildIgnoreMapFromSource()', () => {
  it('returns a clean map when no directives are present', () => {
    const map = buildIgnoreMapFromSource('<h1>$Title</h1>');
    assert.strictEqual(map.fileIgnore, false);
    assert.strictEqual(map.nextLineIgnores.size, 0);
    assert.strictEqual(map.disableRanges.length, 0);
  });

  it('recognises the file directive on line 0', () => {
    const src = '<%-- silverstripe-ignore file --%>\n<h1>$Title</h1>';
    const map = buildIgnoreMapFromSource(src);
    assert.strictEqual(map.fileIgnore, true);
  });

  it('ignores the file directive when it is not on line 0', () => {
    const src = '\n<%-- silverstripe-ignore file --%>\n<h1>$Title</h1>';
    const map = buildIgnoreMapFromSource(src);
    assert.strictEqual(map.fileIgnore, false);
  });

  it('adds line+1 to nextLineIgnores for a next-line directive', () => {
    // Directive is on line 0 → suppresses line 1.
    const src = '<%-- silverstripe-ignore next-line --%>\n<h1>$Title</h1>';
    const map = buildIgnoreMapFromSource(src);
    assert.ok(map.nextLineIgnores.has(1), 'line 1 should be suppressed');
    assert.ok(!map.nextLineIgnores.has(0), 'line 0 should not be suppressed');
  });

  it('records a disable+enable range', () => {
    const src = [
      'line 0',
      '<%-- silverstripe-ignore disable --%>',
      'line 2',
      '<%-- silverstripe-ignore enable --%>',
      'line 4',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    assert.strictEqual(map.disableRanges.length, 1);
    assert.deepStrictEqual(map.disableRanges[0], [1, 3]);
  });

  it('an unclosed disable suppresses through end-of-file', () => {
    const src = [
      'line 0',
      '<%-- silverstripe-ignore disable --%>',
      'line 2',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    assert.strictEqual(map.disableRanges.length, 1);
    // End should be lineCount - 1 = 2.
    assert.deepStrictEqual(map.disableRanges[0], [1, 2]);
  });

  it('handles multiple next-line directives', () => {
    const src = [
      '<%-- silverstripe-ignore next-line --%>',  // line 0 → suppresses line 1
      'bad line',
      '<%-- silverstripe-ignore next-line --%>',  // line 2 → suppresses line 3
      'bad line',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    assert.ok(map.nextLineIgnores.has(1));
    assert.ok(map.nextLineIgnores.has(3));
    assert.ok(!map.nextLineIgnores.has(0));
  });
});

// ─── isIgnored ────────────────────────────────────────────────────────────────

describe('diagnosticsProvider - isIgnored()', () => {
  it('returns false when nothing is suppressed', () => {
    assert.strictEqual(isIgnored(5, emptyIgnoreMap()), false);
  });

  it('returns true when fileIgnore is set', () => {
    const map: IgnoreMap = { fileIgnore: true, nextLineIgnores: new Set(), disableRanges: [] };
    assert.strictEqual(isIgnored(0, map), true);
    assert.strictEqual(isIgnored(999, map), true);
  });

  it('returns true for a line in nextLineIgnores', () => {
    const map: IgnoreMap = {
      fileIgnore: false,
      nextLineIgnores: new Set([3]),
      disableRanges: [],
    };
    assert.strictEqual(isIgnored(3, map), true);
    assert.strictEqual(isIgnored(4, map), false);
  });

  it('returns true for a line inside a disable range', () => {
    const map: IgnoreMap = {
      fileIgnore: false,
      nextLineIgnores: new Set(),
      disableRanges: [[2, 5]],
    };
    assert.strictEqual(isIgnored(2, map), true);
    assert.strictEqual(isIgnored(4, map), true);
    assert.strictEqual(isIgnored(5, map), true);
    assert.strictEqual(isIgnored(6, map), false);
    assert.strictEqual(isIgnored(1, map), false);
  });
});

// ─── detectUnclosedBlocks ─────────────────────────────────────────────────────

describe('diagnosticsProvider - detectUnclosedBlocks()', () => {
  it('returns empty for balanced if/end_if', () => {
    const src = '<% if $Cond %><p>Yes</p><% end_if %>';
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  it('returns empty for balanced loop/end_loop', () => {
    const src = '<% loop $Items %><p>$Item</p><% end_loop %>';
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  it('returns empty for balanced with/end_with', () => {
    const src = '<% with $Page %><p>$Title</p><% end_with %>';
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  it('detects an unclosed if block', () => {
    const src = '<% if $Cond %><p>Yes</p>';
    const issues = detectUnclosedBlocks(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'if');
    assert.strictEqual(issues[0].isOrphan, false);
  });

  it('detects an orphan end_if (no matching open)', () => {
    const src = '<p>Hello</p><% end_if %>';
    const issues = detectUnclosedBlocks(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'if');
    assert.strictEqual(issues[0].isOrphan, true);
  });

  it('detects nested unclosed blocks', () => {
    const src = '<% if $A %><% loop $Items %><p>$Item</p>';
    const issues = detectUnclosedBlocks(src);
    // Both `if` and `loop` are never closed.
    assert.strictEqual(issues.length, 2);
    const keywords = issues.map((i) => i.keyword).sort();
    assert.deepStrictEqual(keywords, ['if', 'loop']);
  });

  it('handles else without changing the open count', () => {
    const src = '<% if $Cond %><p>Yes</p><% else %><p>No</p><% end_if %>';
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  it('handles else_if without changing the open count', () => {
    const src = '<% if $A %>A<% else_if $B %>B<% else %>C<% end_if %>';
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  it('handles cached/end_cached', () => {
    const src = '<% cached $Key %><p>Content</p><% end_cached %>';
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  it('uncached maps to the cached close keyword', () => {
    const src = '<% uncached %><p>Content</p>';
    const issues = detectUnclosedBlocks(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'cached');
  });

  it('correctly reports line number for unclosed block', () => {
    const src = 'line0\n<% if $Cond %>\nline2';
    const issues = detectUnclosedBlocks(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].line, 1);
  });

  it('does not report issues suppressed by an ignore map', () => {
    const src = '<% if $Cond %><p>Yes</p>';
    const ignoreMap = buildIgnoreMapFromSource(
      '<%-- silverstripe-ignore next-line --%>\n<% if $Cond %><p>Yes</p>'
    );
    // Build a map that suppresses line 1 (where the `if` appears).
    const customMap: IgnoreMap = {
      fileIgnore: false,
      nextLineIgnores: new Set([0]), // line 0 is where the `if` is
      disableRanges: [],
    };
    const issues = detectUnclosedBlocks(src, customMap);
    assert.strictEqual(issues.length, 0, 'suppressed line should produce no issues');
    void ignoreMap; // used only to demonstrate the API shape
  });

  it('returns empty for a completely ignored file', () => {
    const map: IgnoreMap = { fileIgnore: true, nextLineIgnores: new Set(), disableRanges: [] };
    const src = '<% if $Cond %><p>bad</p>';
    assert.deepStrictEqual(detectUnclosedBlocks(src, map), []);
  });

  it('does not validate block tags inside SS template comments', () => {
    const src = '<%-- <% if $Cond %>commented<% end_if %> --%>';
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });

  it('does not validate block tags inside HTML comments', () => {
    const src = '<!-- <% if $Cond %>commented<% end_if %> -->';
    assert.deepStrictEqual(detectUnclosedBlocks(src), []);
  });
});

// ─── detectBareVariables ──────────────────────────────────────────────────────

describe('diagnosticsProvider - detectBareVariables()', () => {
  it('returns empty for properly prefixed variables in block tags', () => {
    const src = '<% if $Title %><p>Yes</p><% end_if %>';
    assert.deepStrictEqual(detectBareVariables(src), []);
  });

  it('returns empty when there are no variables at all', () => {
    const src = '<p>Hello World</p>';
    assert.deepStrictEqual(detectBareVariables(src), []);
  });

  it('detects a bare variable inside an if tag', () => {
    const src = '<% if Title %><p>Yes</p><% end_if %>';
    const issues = detectBareVariables(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].name, 'Title');
  });

  it('detects a bare variable inside a loop tag', () => {
    const src = '<% loop Items %><p>$Item</p><% end_loop %>';
    const issues = detectBareVariables(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].name, 'Items');
  });

  it('detects a bare variable inside a with tag', () => {
    const src = '<% with Page %><p>$Title</p><% end_with %>';
    const issues = detectBareVariables(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].name, 'Page');
  });

  it('detects a bare variable inside an else_if tag', () => {
    const src = '<% if $A %>A<% else_if FooBar %>B<% end_if %>';
    const issues = detectBareVariables(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].name, 'FooBar');
  });

  it('detects a bare variable in negated if tag (`if not Foo`)', () => {
    const src = '<% if not Foo %><p>Yes</p><% end_if %>';
    const issues = detectBareVariables(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].name, 'Foo');
  });

  it('does not flag a negated if variable when properly prefixed (`if not $Foo`)', () => {
    const src = '<% if not $Foo %><p>Yes</p><% end_if %>';
    assert.deepStrictEqual(detectBareVariables(src), []);
  });

  it('detects multiple bare variables across different block tags', () => {
    const src = '<% if Title %><% loop Items %><p>$Item</p><% end_loop %><% end_if %>';
    const issues = detectBareVariables(src);
    assert.strictEqual(issues.length, 2);
    const varNames = issues.map((i) => i.name).sort();
    assert.deepStrictEqual(varNames, ['Items', 'Title']);
  });

  it('does not flag plain text', () => {
    const src = '<p>Title</p>';
    assert.deepStrictEqual(detectBareVariables(src), []);
  });

  it('correctly reports the line number', () => {
    const src = 'line0\n<% if Title %>\nline2';
    const issues = detectBareVariables(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].line, 1);
  });

  it('correctly reports the offset (points to start of variable name)', () => {
    // "<% if Title %>" — "Title" starts at index 7.
    const src = '<% if Title %>';
    const issues = detectBareVariables(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(src.slice(issues[0].offset, issues[0].offset + issues[0].name.length), 'Title');
  });

  it('does not report issues suppressed by a next-line ignore', () => {
    const src = '<%-- silverstripe-ignore next-line --%>\n<% if Title %><% end_if %>';
    const map = buildIgnoreMapFromSource(src);
    const issues = detectBareVariables(src, map);
    assert.strictEqual(issues.length, 0, 'next-line suppression should prevent SS_W001');
  });

  it('does not report issues suppressed by a disable/enable range', () => {
    const src = [
      '<%-- silverstripe-ignore disable --%>',
      '<% if Title %><% end_if %>',
      '<% loop Items %><% end_loop %>',
      '<%-- silverstripe-ignore enable --%>',
      '<% if FooBar %><% end_if %>',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    const issues = detectBareVariables(src, map);
    // Lines 1-3 are suppressed; line 4 (FooBar) is not.
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].name, 'FooBar');
  });

  it('suppresses all variables when fileIgnore is set', () => {
    const map: IgnoreMap = { fileIgnore: true, nextLineIgnores: new Set(), disableRanges: [] };
    const src = '<% if Title %><% loop Items %><% end_loop %><% end_if %>';
    assert.deepStrictEqual(detectBareVariables(src, map), []);
  });

  it('does not validate bare-variable patterns inside SS template comments', () => {
    const src = '<%-- <% if Title %>commented<% end_if %> --%>';
    assert.deepStrictEqual(detectBareVariables(src), []);
  });

  it('does not validate bare-variable patterns inside HTML comments', () => {
    const src = '<!-- <% if Title %>commented<% end_if %> -->';
    assert.deepStrictEqual(detectBareVariables(src), []);
  });

  // Package.json-settings related: the diagnostics provider is wired up via
  // registerDiagnosticsSupport().  Those settings only affect whether the
  // provider is registered at all, not the logic tested here — so no setting
  // tests are needed at this level.
});

// ─── detectUnclosedBlocks (indentation-aware matching) ────────────────────────

describe('diagnosticsProvider - detectUnclosedBlocks() - indentation-aware', () => {
  /**
   * Helper: build a multi-line source from an array of [indent, tag] pairs
   * so test inputs look readable.
   */
  function makeTemplate(lines: string[]): string {
    return lines.join('\n');
  }

  it('reports the inner if when a nested if is missing its end_if', () => {
    // Outer if at col=0, inner if at col=4.  Inner end_if is removed, so
    // VarA's outer end_if should consume VarA and report VarB as unclosed.
    const src = makeTemplate([
      '<% if $VarA %>',
      '    <% if $VarB %>',
      '        <p>content</p>',
      // no end_if for VarB
      '<% end_if %>',
    ]);
    const issues = detectUnclosedBlocks(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'if');
    assert.strictEqual(issues[0].isOrphan, false);
    // Should point to VarB’s line (line 1), not VarA’s (line 0).
    assert.strictEqual(issues[0].line, 1);
  });

  it('reports the outer if when the outer end_if is removed', () => {
    const src = makeTemplate([
      '<% if $VarA %>',
      '    <% if $VarB %>',
      '        <p>content</p>',
      '    <% end_if %>',
      // no outer end_if for VarA
    ]);
    const issues = detectUnclosedBlocks(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'if');
    // Should point to VarA’s line (line 0).
    assert.strictEqual(issues[0].line, 0);
  });

  it('correctly identifies the deepest unclosed loop when nested', () => {
    const src = makeTemplate([
      '<% loop $Items %>',
      '    <% loop $SubItems %>',
      '        <p>content</p>',
      // missing end_loop for SubItems
      '<% end_loop %>',
    ]);
    const issues = detectUnclosedBlocks(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].keyword, 'loop');
    assert.strictEqual(issues[0].line, 1); // SubItems line
  });
});

// ─── IndexOptions settings (validated via indexerManager getConfig shape) ────

// Settings for silverstripe.index.includeFolders and excludeFolders are tested
// indirectly through the indexer settings being read by IndexerManager during
// extension activation.  The pure IndexOptions shape is verified here.
describe('IndexOptions interface', () => {
  it('accepts an empty includeFolders and exclude list', () => {
    // We just verify the shape compiles correctly.  Actual file-scan behaviour
    // is integration-tested via buildIndex(), which requires VS Code FS APIs.
    const options: import('../../indexer/phpIndexer').IndexOptions = {
      includeVendor: false,
      exclude: [],
      includeFolders: [],
    };
    assert.ok(Array.isArray(options.includeFolders));
    assert.ok(Array.isArray(options.exclude));
  });

  it('includeFolders takes priority (structure verified)', () => {
    const options: import('../../indexer/phpIndexer').IndexOptions = {
      includeVendor: true, // should be ignored when includeFolders is set
      exclude: ['**/cache/**', 'app/legacy/**'],
      includeFolders: ['app', 'custom/src'],
    };
    // The actual glob logic lives in buildGlobs() which is internal.
    // Here we just verify the data shape is accepted without TypeScript errors.
    assert.strictEqual(options.includeFolders.length, 2);
    assert.strictEqual(options.exclude.length, 2);
  });
});
