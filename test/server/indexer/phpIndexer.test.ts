/**
 * phpIndexer.test.ts — pure PHP parsing tests.
 *
 * The parser uses simple regexes anchored to line starts, so test fixtures
 * are written with normal multi-line PHP formatting.
 */

import * as assert from 'assert';
import {
  parsePhpContent,
  getMembersInHierarchy,
  findAllMemberMatches,
  memberMatchesVariable,
  serialiseIndex,
  deserialiseIndex,
  type PhpIndex,
} from '../../../src/server/features/indexer/phpIndexer';

const PAGE_PHP = [
  '<?php',
  '',
  'namespace App\\Page;',
  '',
  'class HomePage extends SiteTree',
  '{',
  "    public $Title = '';",
  '',
  '    public function getTagline(): string',
  '    {',
  "        return 'Welcome';",
  '    }',
  '',
  '    private static array $has_one = [',
  "        'Hero' => 'Image',",
  '    ];',
  '}',
  '',
].join('\n');

describe('phpIndexer.parsePhpContent()', () => {
  it('extracts namespace, class, FQCN', () => {
    const info = parsePhpContent(PAGE_PHP, '/abs/HomePage.php');
    assert.ok(info);
    assert.strictEqual(info!.namespace, 'App\\Page');
    assert.strictEqual(info!.shortName, 'HomePage');
    assert.strictEqual(info!.fqcn, 'App\\Page\\HomePage');
    assert.strictEqual(info!.parentClass, 'SiteTree');
  });

  it('captures properties and methods', () => {
    const info = parsePhpContent(PAGE_PHP, '/abs/HomePage.php')!;
    const memberNames = info.members.map((m) => m.name).sort();
    assert.deepStrictEqual(memberNames, ['Title', 'getTagline']);
  });

  it('returns null for files without a class', () => {
    assert.strictEqual(parsePhpContent('<?php // empty', '/x.php'), null);
  });

  it('captures relations', () => {
    const info = parsePhpContent(PAGE_PHP, '/abs/HomePage.php')!;
    assert.strictEqual(info.relations.get('Hero'), 'Image');
  });
});

const BASE_PHP = [
  '<?php',
  '',
  'namespace App;',
  '',
  'class Base',
  '{',
  '    public function getName(): string',
  '    {',
  "        return '';",
  '    }',
  '}',
  '',
].join('\n');

const CHILD_PHP = [
  '<?php',
  '',
  'namespace App;',
  '',
  'class Child extends Base',
  '{',
  '    public function getAge(): int',
  '    {',
  '        return 0;',
  '    }',
  '}',
  '',
].join('\n');

describe('phpIndexer.getMembersInHierarchy() / findAllMemberMatches()', () => {
  it('walks parent chain by FQCN', () => {
    const index: PhpIndex = { byFqcn: new Map(), byShortName: new Map() };
    addToIndex(index, parsePhpContent(BASE_PHP, '/Base.php'));
    addToIndex(index, parsePhpContent(CHILD_PHP, '/Child.php'));
    const members = getMembersInHierarchy(index, 'App\\Child');
    const names = members.map((m) => m.name).sort();
    assert.deepStrictEqual(names, ['getAge', 'getName']);
  });

  it('findAllMemberMatches returns case-insensitive matches', () => {
    const index: PhpIndex = { byFqcn: new Map(), byShortName: new Map() };
    const c = parsePhpContent(
      [
        '<?php',
        'namespace App;',
        'class X',
        '{',
        '    public function getTitle(): string',
        '    {',
        "        return '';",
        '    }',
        '}',
      ].join('\n'),
      '/X.php'
    );
    addToIndex(index, c);
    const matches = findAllMemberMatches(index, 'Title');
    assert.strictEqual(matches.length, 1);
    assert.strictEqual(matches[0].name, 'getTitle');
  });
});

describe('phpIndexer.memberMatchesVariable()', () => {
  it('matches by exact, getter, is/has prefix', () => {
    assert.strictEqual(memberMatchesVariable('Title', 'title'), true);
    assert.strictEqual(memberMatchesVariable('getTitle', 'Title'), true);
    assert.strictEqual(memberMatchesVariable('isVisible', 'Visible'), true);
    assert.strictEqual(memberMatchesVariable('hasFoo', 'Foo'), true);
    assert.strictEqual(memberMatchesVariable('foo', 'Bar'), false);
  });
});

describe('phpIndexer.serialise/deserialise', () => {
  it('roundtrips an index', () => {
    const index: PhpIndex = { byFqcn: new Map(), byShortName: new Map() };
    addToIndex(index, parsePhpContent(PAGE_PHP, '/abs/HomePage.php'));
    const json = serialiseIndex(index);
    const out = deserialiseIndex(json);
    assert.strictEqual(out.byFqcn.size, 1);
    const restored = out.byFqcn.get('App\\Page\\HomePage');
    assert.ok(restored);
    assert.strictEqual(restored!.shortName, 'HomePage');
  });
});

function addToIndex(index: PhpIndex, info: ReturnType<typeof parsePhpContent>): void {
  if (!info) {
    return;
  }
  index.byFqcn.set(info.fqcn, info);
  const list = index.byShortName.get(info.shortName) ?? [];
  list.push(info);
  index.byShortName.set(info.shortName, list);
}
