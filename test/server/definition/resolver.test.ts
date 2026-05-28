/**
 * resolver.test.ts — pure helpers from the definition resolver.
 */

import * as assert from 'assert';
import {
  findBestMember,
  splitExpression,
} from '../../../src/server/features/definition/resolver';
import type { PhpMember } from '../../../src/server/features/indexer/phpIndexer';

const stubMember = (overrides: Partial<PhpMember>): PhpMember => ({
  name: 'X',
  kind: 'method',
  line: 0,
  character: 0,
  filePath: '/x.php',
  ...overrides,
});

describe('definition.findBestMember', () => {
  it('prefers property over getter', () => {
    const members: PhpMember[] = [
      stubMember({ name: 'Title', kind: 'property' }),
      stubMember({ name: 'getTitle', kind: 'method' }),
    ];
    const m = findBestMember(members, 'Title');
    assert.strictEqual(m?.name, 'Title');
  });

  it('falls back to getter when no property', () => {
    const members: PhpMember[] = [stubMember({ name: 'getTitle', kind: 'method' })];
    assert.strictEqual(findBestMember(members, 'Title')?.name, 'getTitle');
  });

  it('falls back to is/has when no getter', () => {
    const members: PhpMember[] = [stubMember({ name: 'isVisible', kind: 'method' })];
    assert.strictEqual(findBestMember(members, 'Visible')?.name, 'isVisible');
  });

  it('returns null on no match', () => {
    assert.strictEqual(findBestMember([], 'Nope'), null);
  });
});

describe('definition.splitExpression', () => {
  it('splits $Page.Title with cursor on Title', () => {
    const r = splitExpression('$Page.Title', '$Page.'.length);
    assert.ok(r);
    assert.strictEqual(r!.name, 'Title');
    assert.strictEqual(r!.index, 1);
    assert.deepStrictEqual(r!.allSegments, ['Page', 'Title']);
  });

  it('splits $Page.Title with cursor on Page', () => {
    const r = splitExpression('$Page.Title', 1);
    assert.ok(r);
    assert.strictEqual(r!.name, 'Page');
    assert.strictEqual(r!.index, 0);
  });
});
