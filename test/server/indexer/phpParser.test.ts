/**
 * phpParser.test.ts — what the index learns from a PHP file.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

import { findMember, parseConfigExtensions } from '../../../src/server/features/indexer/phpIndex';
import { parsePhp, type PhpMember } from '../../../src/server/features/indexer/phpParser';

const SITE = path.join(__dirname, '..', '..', '..', '..', 'test', 'fixtures', 'site');
/**
 * Parses a PHP file of the fixture site.
 *
 * @param {string} file - Path below the site.
 * @returns {PhpClass[]} Its classes.
 * @throws {Error} If it does not exist.
 */
const read = (file: string) => {
  const filePath = path.join(SITE, file);
  return parsePhp(fs.readFileSync(filePath, 'utf-8'), filePath);
};
/**
 * Parses a class with this body.
 *
 * @param {string} body - Code between its braces.
 * @returns {PhpMember} Its first member.
 */
const one = (body: string): PhpMember => parsePhp(`<?php\nclass A {\n${body}\n}`, '/A.php')[0].members[0];

describe('parsePhp()', () => {
  it('finds the name of an interface, not the same letters in its keyword', () => {
    const [found] = parsePhp('<?php\ninterface face {\n}', '/face.php');
    assert.deepStrictEqual([found.fqcn, found.line, found.character], ['face', 1, 'interface '.length]);
  });

  it('ignores code in comments and strings', () => {
    const classes = read('app/src/Page.php');
    assert.deepStrictEqual(classes.map((c) => c.fqcn), ['Page']);
    assert.deepStrictEqual(
      // The file also has members in comments and strings, which are not here.
      classes[0].members.map((m) => m.name),
      ['Title', 'Author', 'Link', 'getSecret', 'Summary']
    );
  });

  it('resolves names through namespaces, imports and aliases', () => {
    const [page] = read('app/src/Page.php');
    assert.strictEqual(page.parent, 'SilverStripe\\ORM\\DataObject');
    assert.strictEqual(findMember(page.members, 'Author')?.type?.name, 'App\\Model\\Person');
    const [grouped] = parsePhp('<?php\nuse A\\{B, C as D};\nclass X extends D {}', '/X.php');
    assert.strictEqual(grouped.parent, 'A\\C');
  });

  it('reads config with or without a type, and in either array syntax', () => {
    const [person] = read('app/src/Model/Person.php');
    assert.strictEqual(
      findMember(person.members, 'Name')?.type?.name,
      'SilverStripe\\ORM\\FieldType\\DBVarchar'
    );
    assert.deepStrictEqual(findMember(person.members, 'Posts')?.type, {
      name: 'App\\Model\\Post',
      list: true,
    });
  });

  it('reads annotations, traits and rendered templates', () => {
    const [person] = read('app/src/Model/Person.php');
    assert.deepStrictEqual(findMember(person.members, 'Friends')?.type, {
      name: 'App\\Model\\Person',
      list: true,
    });
    assert.strictEqual(findMember(person.members, 'Nickname')?.kind, 'property');
    assert.deepStrictEqual(person.mixins, ['App\\Model\\Greets']);
    assert.deepStrictEqual(person.templates, ['App/ProfileCard']);
  });

  it('indexes every class in a file', () => {
    const classes = parsePhp('<?php\nclass A {}\nfinal class A_Controller extends A {}', '/A.php');
    assert.deepStrictEqual(classes.map((c) => c.shortName), ['A', 'A_Controller']);
  });

  it('records positions of names', () => {
    const member = one('    public function getFoo() {}');
    assert.deepStrictEqual([member.line, member.character], [2, 20]);
  });

  it('describes parameters', () => {
    const { params } = one('/** @param int $a Width in px */\npublic function f(int $a, $b = [1, 2], ...$c) {}');
    assert.deepStrictEqual(
      params?.map((p) => [p.label, p.required, p.variadic]),
      [['int $a', true, false], ['$b = [1, 2]', false, false], ['...$c', false, true]]
    );
    assert.strictEqual(params?.[0].doc, 'Width in px');
  });

  it('prefers an annotated item type over a bare native list type', () => {
    const member = one('/** @return DataList<Page> */\npublic function f(): DataList {}');
    assert.deepStrictEqual(member.type, { name: 'Page', list: true });
  });
});

describe('parseConfigExtensions()', () => {
  it('reads list and keyed entries and stops at the next key', () => {
    const yaml = [
      'App\\A:',
      '  extensions:',
      '    - App\\X',
      '    named: App\\Y # why',
      // Not extensions, so `App\Z` must be left out.
      '  other:',
      '    - App\\Z',
      'App\\B:',
      '  extensions:',
      "  - 'App\\W'",
    ].join('\n');
    assert.deepStrictEqual(parseConfigExtensions(yaml), [
      ['App\\A', 'App\\X'],
      ['App\\A', 'App\\Y'],
      ['App\\B', 'App\\W'],
    ]);
  });
});
