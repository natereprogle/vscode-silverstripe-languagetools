/**
 * phpIndexer.test.ts
 *
 * Unit tests for the PHP indexer: parsePhpContent(), getMembersInHierarchy(),
 * findAllMemberMatches(), memberMatchesVariable(), serialiseIndex(),
 * deserialiseIndex(), and the line/character position computation.
 *
 * All tests are pure (no VS Code runtime required).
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
  type PhpClassInfo,
  type PhpMember,
} from '../../indexer/phpIndexer';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Build a minimal PhpIndex from a ClassInfo array. */
function buildIndex(classes: PhpClassInfo[]): PhpIndex {
  const byFqcn = new Map<string, PhpClassInfo>();
  const byShortName = new Map<string, PhpClassInfo[]>();

  for (const c of classes) {
    byFqcn.set(c.fqcn, c);
    const list = byShortName.get(c.shortName) ?? [];
    list.push(c);
    byShortName.set(c.shortName, list);
  }

  return { byFqcn, byShortName };
}

/** Return member names from an array of PhpMember objects. */
function names(members: PhpMember[]): string[] {
  return members.map((m) => m.name);
}

// ─── parsePhpContent ─────────────────────────────────────────────────────────

describe('phpIndexer - parsePhpContent()', () => {
  it('returns null for a file with no class', () => {
    const result = parsePhpContent('<?php echo "hello";', '/tmp/foo.php');
    assert.strictEqual(result, null);
  });

  it('parses a simple class with namespace', () => {
    const src = `<?php
namespace App\\Model;
class MyPage extends Page {
  public function getTitle(): string { return ''; }
}`;
    const result = parsePhpContent(src, '/tmp/MyPage.php');
    assert.ok(result, 'should return class info');
    assert.strictEqual(result.shortName, 'MyPage');
    assert.strictEqual(result.namespace, 'App\\Model');
    assert.strictEqual(result.fqcn, 'App\\Model\\MyPage');
    assert.strictEqual(result.parentClass, 'Page');
    assert.strictEqual(result.filePath, '/tmp/MyPage.php');
  });

  it('parses a class without namespace', () => {
    const src = `<?php
class SimplePage {
  public $Title = '';
}`;
    const result = parsePhpContent(src, '/tmp/SimplePage.php');
    assert.ok(result);
    assert.strictEqual(result.fqcn, 'SimplePage');
    assert.strictEqual(result.namespace, '');
    assert.strictEqual(result.parentClass, null);
  });

  it('indexes public methods', () => {
    const src = `<?php
class Post {
  public function getTitle(): string { return ''; }
  public function getContent(): string { return ''; }
}`;
    const result = parsePhpContent(src, '/tmp/Post.php');
    assert.ok(result);
    const methodNames = result.members.filter((m) => m.kind === 'method').map((m) => m.name);
    assert.ok(methodNames.includes('getTitle'), 'getTitle should be indexed');
    assert.ok(methodNames.includes('getContent'), 'getContent should be indexed');
  });

  it('indexes public properties', () => {
    const src = `<?php
class Post {
  public $Author = '';
  protected $InternalState = false;
}`;
    const result = parsePhpContent(src, '/tmp/Post.php');
    assert.ok(result);
    const propNames = result.members.filter((m) => m.kind === 'property').map((m) => m.name);
    assert.ok(propNames.includes('Author'), 'Author property should be indexed');
    assert.ok(propNames.includes('InternalState'), 'protected property should be indexed');
  });

  it('skips SilverStripe static config arrays from property list', () => {
    const src = `<?php
class Post {
  private static array $db = ['Title' => 'Varchar'];
  private static array $has_one = ['Author' => 'Member'];
}`;
    const result = parsePhpContent(src, '/tmp/Post.php');
    assert.ok(result);
    const propNames = result.members.filter((m) => m.kind === 'property').map((m) => m.name);
    assert.ok(!propNames.includes('db'), '$db should not appear as a member');
    assert.ok(!propNames.includes('has_one'), '$has_one should not appear as a member');
  });

  it('skips magic __construct but keeps __toString', () => {
    const src = `<?php
class Foo {
  public function __construct() {}
  public function __destruct() {}
  public function __toString(): string { return ''; }
  public function getLabel(): string { return ''; }
}`;
    const result = parsePhpContent(src, '/tmp/Foo.php');
    assert.ok(result);
    const methodNames = names(result.members.filter((m) => m.kind === 'method'));
    assert.ok(!methodNames.includes('__construct'), '__construct should be skipped');
    assert.ok(!methodNames.includes('__destruct'), '__destruct should be skipped');
    assert.ok(methodNames.includes('__toString'), '__toString should be kept');
    assert.ok(methodNames.includes('getLabel'));
  });

  it('stores correct line number — no off-by-one on blank line before method', () => {
    const src = `<?php
class Foo {

  public function getTitle(): string { return ''; }
}`;
    // The blank line is at index 2 (0-based). The method is at index 3.
    const result = parsePhpContent(src, '/tmp/Foo.php');
    assert.ok(result);
    const method = result.members.find((m) => m.name === 'getTitle');
    assert.ok(method, 'getTitle should be indexed');
    // Line 3 (0-based) in the source above.
    assert.strictEqual(method.line, 3, 'method line should be 3, not 2 (off-by-one check)');
  });

  it('character is the offset of the method name on its line', () => {
    const src = `<?php
class Foo {
  public function getTitle(): string { return ''; }
}`;
    const result = parsePhpContent(src, '/tmp/Foo.php');
    assert.ok(result);
    const method = result.members.find((m) => m.name === 'getTitle');
    assert.ok(method);
    // "  public function getTitle" — "getTitle" starts at column 18 (0-based).
    assert.strictEqual(method.character, 18);
  });

  it('parses ORM relations from $has_one', () => {
    const src = `<?php
class Post {
  private static array $has_one = [
    'Author' => 'Member',
    'Category' => 'PostCategory',
  ];
}`;
    const result = parsePhpContent(src, '/tmp/Post.php');
    assert.ok(result);
    assert.ok(result.relations.has('Author'), 'Author relation should be indexed');
    assert.strictEqual(result.relations.get('Author'), 'Member');
    assert.ok(result.relations.has('Category'));
  });

  it('extracts PHP 7+ return type hint', () => {
    const src = `<?php
class Foo {
  public function getPage(): Page { return new Page(); }
}`;
    const result = parsePhpContent(src, '/tmp/Foo.php');
    assert.ok(result);
    const method = result.members.find((m) => m.name === 'getPage');
    assert.ok(method);
    assert.strictEqual(method.returnType, 'Page');
  });

  it('does not store primitive return types', () => {
    const src = `<?php
class Foo {
  public function getTitle(): string { return ''; }
  public function getCount(): int { return 0; }
}`;
    const result = parsePhpContent(src, '/tmp/Foo.php');
    assert.ok(result);
    for (const m of result.members) {
      assert.strictEqual(m.returnType, undefined, `${m.name} should not have returnType`);
    }
  });

  it('extracts return type from PHPDoc @return', () => {
    const src = `<?php
class Foo {
  /**
   * @return Page
   */
  public function getPage() { return new Page(); }
}`;
    const result = parsePhpContent(src, '/tmp/Foo.php');
    assert.ok(result);
    const method = result.members.find((m) => m.name === 'getPage');
    assert.ok(method);
    assert.strictEqual(method.returnType, 'Page');
  });
});

// ─── getMembersInHierarchy ────────────────────────────────────────────────────

describe('phpIndexer - getMembersInHierarchy()', () => {
  it('returns empty array for unknown FQCN', () => {
    const idx = buildIndex([]);
    assert.deepStrictEqual(getMembersInHierarchy(idx, 'Unknown\\Class'), []);
  });

  it('returns members of a single class', () => {
    const cls = parsePhpContent(
      `<?php
namespace App;
class Post {
  public function getTitle(): string { return ''; }
}`,
      '/tmp/Post.php'
    )!;
    const idx = buildIndex([cls]);
    const members = getMembersInHierarchy(idx, 'App\\Post');
    assert.ok(names(members).includes('getTitle'));
  });

  it('includes inherited members from parent class', () => {
    const parent = parsePhpContent(
      `<?php
namespace App;
class BasePage {
  public function getBaseField(): string { return ''; }
}`,
      '/tmp/BasePage.php'
    )!;

    const child = parsePhpContent(
      `<?php
namespace App;
class ChildPage extends BasePage {
  public function getChildField(): string { return ''; }
}`,
      '/tmp/ChildPage.php'
    )!;

    const idx = buildIndex([parent, child]);
    const members = getMembersInHierarchy(idx, 'App\\ChildPage');
    assert.ok(names(members).includes('getChildField'), 'own member present');
    assert.ok(names(members).includes('getBaseField'), 'inherited member present');
  });

  it('does not recurse infinitely when parent == child (guard)', () => {
    // Construct a class that points to itself as parent — should not loop.
    const cls: PhpClassInfo = {
      fqcn: 'SelfRef',
      shortName: 'SelfRef',
      namespace: '',
      parentClass: 'SelfRef',
      filePath: '/tmp/SelfRef.php',
      line: 0,
      members: [],
      relations: new Map(),
    };
    const idx = buildIndex([cls]);
    // Should not throw or hang.
    const members = getMembersInHierarchy(idx, 'SelfRef');
    assert.ok(Array.isArray(members));
  });

  it('child members come before parent members', () => {
    const parent = parsePhpContent(
      `<?php
class Base {
  public function sharedMethod(): string { return ''; }
}`,
      '/tmp/Base.php'
    )!;

    const child = parsePhpContent(
      `<?php
class Child extends Base {
  public function ownMethod(): string { return ''; }
}`,
      '/tmp/Child.php'
    )!;

    const idx = buildIndex([parent, child]);
    const members = getMembersInHierarchy(idx, 'Child');
    // ownMethod should appear before sharedMethod
    const ownIdx = members.findIndex((m) => m.name === 'ownMethod');
    const sharedIdx = members.findIndex((m) => m.name === 'sharedMethod');
    assert.ok(ownIdx < sharedIdx, 'child method should precede parent method');
  });
});

// ─── findAllMemberMatches ─────────────────────────────────────────────────────

describe('phpIndexer - findAllMemberMatches()', () => {
  it('returns empty when index is empty', () => {
    const idx = buildIndex([]);
    assert.deepStrictEqual(findAllMemberMatches(idx, 'Title'), []);
  });

  it('finds exact name match', () => {
    const cls = parsePhpContent(
      `<?php
class Post {
  public function Title(): string { return ''; }
}`,
      '/tmp/Post.php'
    )!;
    const idx = buildIndex([cls]);
    const matches = findAllMemberMatches(idx, 'Title');
    assert.strictEqual(matches.length, 1);
    assert.strictEqual(matches[0].name, 'Title');
  });

  it('finds getter via memberMatchesVariable convention', () => {
    const cls = parsePhpContent(
      `<?php
class Post {
  public function getTitle(): string { return ''; }
}`,
      '/tmp/Post.php'
    )!;
    const idx = buildIndex([cls]);
    const matches = findAllMemberMatches(idx, 'Title');
    assert.ok(matches.some((m) => m.name === 'getTitle'), 'getter should match');
  });

  it('finds matches across multiple classes', () => {
    const a = parsePhpContent(`<?php\nclass A {\n  public function getTitle(): string {}\n}`, '/a.php')!;
    const b = parsePhpContent(`<?php\nclass B {\n  public function getTitle(): string {}\n}`, '/b.php')!;
    const idx = buildIndex([a, b]);
    const matches = findAllMemberMatches(idx, 'Title');
    assert.strictEqual(matches.length, 2);
  });
});

// ─── memberMatchesVariable ────────────────────────────────────────────────────

describe('phpIndexer - memberMatchesVariable()', () => {
  it('matches exact name', () => {
    assert.ok(memberMatchesVariable('Title', 'title'));
  });
  it('matches getX convention', () => {
    assert.ok(memberMatchesVariable('getTitle', 'title'));
  });
  it('matches isX convention', () => {
    assert.ok(memberMatchesVariable('isActive', 'active'));
  });
  it('matches hasX convention', () => {
    assert.ok(memberMatchesVariable('hasChildren', 'children'));
  });
  it('does not match unrelated names', () => {
    assert.ok(!memberMatchesVariable('setTitle', 'title'));
    assert.ok(!memberMatchesVariable('fetchTitle', 'title'));
  });
  it('is case-insensitive', () => {
    assert.ok(memberMatchesVariable('GETTITLE', 'title'));
    assert.ok(memberMatchesVariable('GetTitle', 'TITLE'));
  });
});

// ─── serialiseIndex / deserialiseIndex ────────────────────────────────────────

describe('phpIndexer - serialise/deserialise roundtrip', () => {
  it('roundtrips a populated index', () => {
    const src = `<?php
namespace App;
class Post {
  private static array $has_one = ['Author' => 'Member'];
  public function getTitle(): string { return ''; }
}`;
    const cls = parsePhpContent(src, '/tmp/Post.php')!;
    const original = buildIndex([cls]);

    const json = serialiseIndex(original);
    const restored = deserialiseIndex(json);

    // Classes present.
    assert.ok(restored.byFqcn.has('App\\Post'), 'FQCN should be restored');
    assert.ok(restored.byShortName.has('Post'), 'short name should be restored');

    const restoredCls = restored.byFqcn.get('App\\Post')!;

    // Members present.
    assert.ok(
      restoredCls.members.some((m) => m.name === 'getTitle'),
      'methods should survive roundtrip'
    );

    // Relations present (Map).
    assert.ok(restoredCls.relations instanceof Map, 'relations should be a Map');
    assert.ok(restoredCls.relations.has('Author'), 'relation keys should be restored');
  });

  it('returns empty index for corrupt JSON', () => {
    const idx = deserialiseIndex('NOT_JSON');
    assert.strictEqual(idx.byFqcn.size, 0);
    assert.strictEqual(idx.byShortName.size, 0);
  });

  it('returns empty index for empty string', () => {
    const idx = deserialiseIndex('');
    assert.strictEqual(idx.byFqcn.size, 0);
  });
});
