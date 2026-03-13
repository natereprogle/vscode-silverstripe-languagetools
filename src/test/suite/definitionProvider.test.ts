/**
 * definitionProvider.test.ts
 *
 * Unit tests for the definition provider's pure helper functions:
 *   - findBestMember()   — follows SilverStripe's resolution order
 *   - splitExpression()  — segment parsing for chained variables
 *
 * These tests run without VS Code (pure Mocha + assert).
 */

import * as assert from 'assert';
import { findBestMember, splitExpression } from '../../providers/definitionProvider';
import type { PhpMember } from '../../indexer/phpIndexer';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function member(
  name: string,
  kind: 'method' | 'property',
  extras: Partial<PhpMember> = {}
): PhpMember {
  return { name, kind, line: 0, character: 0, filePath: '/tmp/Foo.php', ...extras };
}

// ─── findBestMember ───────────────────────────────────────────────────────────

describe('definitionProvider - findBestMember()', () => {
  it('returns null for an empty member list', () => {
    assert.strictEqual(findBestMember([], 'Title'), null);
  });

  it('returns null when no member matches', () => {
    const members = [member('getContent', 'method'), member('Body', 'property')];
    assert.strictEqual(findBestMember(members, 'Title'), null);
  });

  // ── Priority 1: property ────────────────────────────────────────────────────

  it('prefers a property over a getter method', () => {
    const prop = member('Title', 'property');
    const getter = member('getTitle', 'method');
    const result = findBestMember([getter, prop], 'Title');
    assert.strictEqual(result, prop, 'property should win over getter');
  });

  it('property match is case-insensitive', () => {
    const prop = member('TITLE', 'property');
    const result = findBestMember([prop], 'title');
    assert.strictEqual(result, prop);
  });

  // ── Priority 2: exact method ────────────────────────────────────────────────

  it('returns a direct method when no property exists', () => {
    const direct = member('title', 'method');
    const getter = member('getTitle', 'method');
    const result = findBestMember([getter, direct], 'title');
    assert.strictEqual(result, direct, 'exact method should win over getter');
  });

  it('exact method is case-insensitive', () => {
    const m = member('Title', 'method');
    const result = findBestMember([m], 'title');
    assert.strictEqual(result, m);
  });

  // ── Priority 3: getter ──────────────────────────────────────────────────────

  it('returns a getter method when no property or direct method exists', () => {
    const getter = member('getTitle', 'method');
    const result = findBestMember([getter], 'Title');
    assert.strictEqual(result, getter);
  });

  it('getter match is case-insensitive', () => {
    const getter = member('GetTitle', 'method');
    const result = findBestMember([getter], 'title');
    assert.strictEqual(result, getter);
  });

  // ── Priority 4: isFoo / hasFoo ──────────────────────────────────────────────

  it('returns an isFoo method when nothing else matches', () => {
    const isMethod = member('isActive', 'method');
    const result = findBestMember([isMethod], 'Active');
    assert.strictEqual(result, isMethod);
  });

  it('returns a hasFoo method when nothing else matches', () => {
    const hasMethod = member('hasChildren', 'method');
    const result = findBestMember([hasMethod], 'Children');
    assert.strictEqual(result, hasMethod);
  });

  it('prefers getter over isFoo', () => {
    const getter = member('getActive', 'method');
    const isMethod = member('isActive', 'method');
    const result = findBestMember([isMethod, getter], 'Active');
    assert.strictEqual(result, getter, 'getter should beat isFoo');
  });

  it('prefers direct method over isFoo', () => {
    const direct = member('Active', 'method');
    const isMethod = member('isActive', 'method');
    const result = findBestMember([isMethod, direct], 'Active');
    assert.strictEqual(result, direct);
  });

  // ── Does not match unrelated conventions ────────────────────────────────────

  it('does not match setFoo methods', () => {
    const setter = member('setTitle', 'method');
    const result = findBestMember([setter], 'Title');
    assert.strictEqual(result, null);
  });
});

// ─── splitExpression ──────────────────────────────────────────────────────────

describe('definitionProvider - splitExpression()', () => {
  it('returns null for an empty string', () => {
    assert.strictEqual(splitExpression('', 0), null);
  });

  it('parses a simple single-segment expression', () => {
    // "$Title" — cursor at position 3 (inside "Title")
    const result = splitExpression('$Title', 3);
    assert.ok(result);
    assert.strictEqual(result.name, 'Title');
    assert.strictEqual(result.index, 0);
    assert.deepStrictEqual(result.allSegments, ['Title']);
  });

  it('identifies the root segment in a chained expression', () => {
    // "$Page.Title" — cursor on "Page" (offset 1)
    const result = splitExpression('$Page.Title', 1);
    assert.ok(result);
    assert.strictEqual(result.name, 'Page');
    assert.strictEqual(result.index, 0);
  });

  it('identifies the second segment in a chained expression', () => {
    // "$Page.Title" — cursor on "Title" (offset 7)
    const result = splitExpression('$Page.Title', 7);
    assert.ok(result);
    assert.strictEqual(result.name, 'Title');
    assert.strictEqual(result.index, 1);
  });

  it('identifies the third segment in a three-part chain', () => {
    // "$Page.Author.Name" — cursor on "Name" (offset 13)
    const result = splitExpression('$Page.Author.Name', 13);
    assert.ok(result);
    assert.strictEqual(result.name, 'Name');
    assert.strictEqual(result.index, 2);
  });

  it('allSegments contains all parsed identifiers', () => {
    const result = splitExpression('$One.Two.Three', 2);
    assert.ok(result);
    assert.deepStrictEqual(result.allSegments, ['One', 'Two', 'Three']);
  });

  it('strips method call arguments from segment name', () => {
    // "$Items.Count()" — cursor at offset 10 (inside "Count")
    const result = splitExpression('$Items.Count()', 8);
    assert.ok(result);
    assert.strictEqual(result.name, 'Count');
  });

  it('cursor exactly on the $ returns null (not a valid identifier position)', () => {
    // Offset 0 on "$Title" points to "$" which is discarded by the -1 adjustment.
    // The adjusted offset is -1, which is before pos=0, so no segment matches.
    const result = splitExpression('$Title', 0);
    assert.strictEqual(result, null);
  });

  it('cursor at the very end of the last segment', () => {
    // "$Title" — offset 6 (past end) should NOT match
    const result = splitExpression('$Title', 7);
    assert.strictEqual(result, null);
  });
});
