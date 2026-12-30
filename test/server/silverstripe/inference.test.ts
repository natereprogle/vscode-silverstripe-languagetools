/**
 * inference.test.ts
 *
 * Types that PHP does not declare: what a method returns, worked out from its
 * code, and what `customise()` gives to a template.
 */

import * as assert from 'assert';
import * as path from 'path';
import type { InlayHintLabelPart } from 'vscode-languageserver/node';

import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import type { Project } from '../../../src/server/features/indexer/project';
import { extractInclude } from '../../../src/server/features/refactor/extractInclude';
import { provideSilverStripeCompletions } from '../../../src/server/features/silverstripe/completion';
import { findDefinitions } from '../../../src/server/features/silverstripe/definition';
import { provideSilverStripeHover } from '../../../src/server/features/silverstripe/hover';
import { getInlayHints } from '../../../src/server/features/silverstripe/inlayHints';
import { DEFAULTS } from '../../../src/server/settings';
import { at, indexSite, open, SITE } from '../site';

// Imports for the classes that the tests add.
const HEADER = '<?php\nuse App\\Model\\Person;\nuse App\\Model\\Post;\nuse SilverStripe\\ORM\\DataObject;\n';

describe('types PHP does not declare', () => {
  let project: Project;
  beforeEach(async () => {
    project = await indexSite();
  });

  /**
   * Adds a PHP file to the index, without writing it to disk.
   *
   * @param {string} name - File name without `.php`.
   * @param {string} body - Code after the imports.
   * @returns {void} Nothing.
   */
  const addPhp = (name: string, body: string): void =>
    project.php.addFile(path.join(SITE, 'app/src', `${name}.php`), HEADER + body);

  /**
   * The hint shown after a variable, or '' for none.
   *
   * @param {string} variable - The variable, which is all the template contains.
   * @param {string} file - Path of the template, which decides its class.
   * @returns {string} The type as shown.
   */
  const hint = (variable: string, file: string): string => {
    const { document, filePath } = open(file, variable);
    const range = { start: document.positionAt(0), end: document.positionAt(variable.length) };
    const [found] = getInlayHints(document, range, filePath, project, { loops: true, conditions: true, variables: true });
    return found ? (found.label as InlayHintLabelPart[])[1].value : '';
  };
  /**
   * What is offered at the cursor.
   *
   * @param {string} marked - Source with `|` at the cursor.
   * @param {string} file - Path of the template.
   * @returns {Map<string, string | undefined>} Detail by label.
   */
  const complete = (marked: string, file: string): Map<string, string | undefined> => {
    const { document, filePath } = open(file, marked.replace('|', ''));
    const list = provideSilverStripeCompletions(document, document.positionAt(marked.indexOf('|')), filePath, project);
    return new Map(list?.items.map((i) => [i.label, i.detail]));
  };
  /**
   * The names reported as unknown.
   *
   * @param {string} source - Template source.
   * @param {string} file - Path of the template.
   * @returns {string[]} One for each diagnostic.
   */
  const unknown = (source: string, file: string): string[] => {
    const { document } = open(file, source);
    return runDiagnostics(document, project).filter((d) => d.code === 'SS_H002').map((d) => document.getText(d.range));
  };

  describe('return types', () => {
    /**
     * The type of `$Thing` when `getThing()` has this body.
     *
     * @param {string} body - Code of the method.
     * @param {string} rest - Other members of the class.
     * @returns {string} The type as shown, or an empty string when it is unknown.
     */
    const returns = (body: string, rest = ''): string => {
      addPhp('Box', `class Box extends DataObject {
        private static $db = ['Title' => 'Varchar', 'Total' => 'Int', 'Bio' => 'HTMLText'];
        private static $has_one = ['Owner' => Person::class];
        private static $has_many = ['Items' => Post::class];
        public function getThing($arg = null) { ${body} }
        ${rest}
      }`);
      return hint('$Thing', 'app/templates/Box.ss');
    };
    /**
     * Checks {@link returns} for several bodies.
     *
     * @param {Record<string, string>} cases - Expected type by method body.
     * @param {string} rest - Other members of the class.
     * @returns {void} Nothing.
     * @throws {AssertionError} If a type differs.
     */
    const check = (cases: Record<string, string>, rest = ''): void => {
      for (const [body, expected] of Object.entries(cases)) {
        assert.strictEqual(returns(body, rest), expected, body);
      }
    };

    it('reads objects, relations and queries', () => {
      check({
        'return new Person();': 'Person',
        'return Person::create();': 'Person',
        'return $this;': 'Box',
        'return new static();': 'Box',
        'return $this->Owner();': 'Person',
        'return $this->Items();': 'Post[]',
        'return Post::get();': 'Post[]',
        "return Post::get()->filter(['A' => 1])->sort('B')->limit(3);": 'Post[]',
        'return Post::get()->first();': 'Post',
        'return Post::get()->first()->Writer();': 'Person',
        'return Post::get_by_id(1);': 'Post',
        'return DataObject::get(Post::class);': 'Post[]',
        'return DataObject::get_one(Post::class);': 'Post',
        'return Injector::inst()->get(Person::class);': 'Person',
        "return $this->dbObject('Title');": '',
        'return PaginatedList::create(Post::get(), $arg);': 'Post[]',
        'return [new Post(), new Post()];': 'Post[]',
      });
    });

    it('reads plain values', () => {
      check({
        "return 'a';": 'string',
        'return 1;': 'int',
        'return 1.5;': 'float',
        'return true;': 'bool',
        'return $arg === 1;': 'bool',
        'return !$arg;': 'bool',
        "return 'a' . $arg;": 'string',
        'return (int) $arg;': 'int',
        "return sprintf('%s', $arg);": 'string',
        "return str_replace('a', 'b', $arg);": 'string',
        "return str_starts_with($arg, 'a');": 'bool',
        "$a = $arg ? 'a' : 1; return $arg ? $a : 'b';": 'string | int',
        'return count($arg) + 1;': 'int',
        'return $this->Title;': 'string',
        'return $this->Total;': 'int',
        'return $this->Items()->count();': 'int',
        "return ['a' => 1];": 'array',
      });
    });

    it('follows variables', () => {
      check({
        '$x = Post::get(); return $x;': 'Post[]',
        '$x = 1; $x = new Post(); return $x;': 'Post',
        '$x = Post::get(); if ($arg) { $x = $x->filter("A", 1); } return $x;': 'Post[]',
        '$x = null; if ($arg) { $x = new Post(); } return $x;': 'Post',
        '$x = new Person(); if ($arg) { $x = new Post(); } return $x;': 'Post | Person',
        'foreach (Post::get() as $id => $p) { return $p; }': 'Post',
        'if ($p = Post::get()->first()) { return $p; }': 'Post',
        '/** @var Post $p */ $p = $arg->thing(); return $p;': 'Post',
        '$l = ArrayList::create(); foreach (Post::get() as $p) { $l->push($p); } return $l;': 'Post[]',
        '$l = []; $l[] = new Post(); return $l;': 'Post[]',
        '$l = new ArrayList(); $l->push($arg); return $l;': '',
      });
    });

    it('combines every return, ignoring null and false', () => {
      check({
        'if ($arg) { return null; } return new Post();': 'Post',
        'if ($arg) { return false; } return $this->Owner();': 'Person',
        'if ($arg) { return false; } return true;': 'bool',
        'return $arg ? new Post() : new Person();': 'Post | Person',
        'return $arg ? $this->Owner() : null;': 'Person',
        'return $this->Owner() ?: Person::create();': 'Person',
        'return Post::get_by_id(1) ?? new Post();': 'Post',
      });
    });

    it('follows other methods, and survives ones that call themselves', () => {
      check(
        {
          'return $this->helper();': 'Post[]',
          'return self::build();': 'Person',
          'return $arg ? $this->getThing() : new Post();': 'Post',
          'return $this->getThing();': '',
          'return $this->ping();': 'Post',
          'return $this->typed;': 'Person',
          'return $this->documented;': 'Post',
        },
        `private function helper() { return Post::get(); }
         public static function build() { return new Person(); }
         public function ping() { return rand() ? $this->pong() : new Post(); }
         public function pong() { return $this->ping(); }
         private ?Person $typed;
         /** @var Post */
         protected $documented;`
      );
    });

    it('says nothing rather than something half right', () => {
      check({
        'return $arg;': '',
        'return $undefined;': '',
        'return $this->nope();': '',
        'if ($arg) { return $arg->thing(); } return new Post();': '',
        'return match ($arg) { 1 => new Post() };': '',
        'yield new Post();': '',
        'return self::SOMETHING;': '',
        '$x = new Post(); $f = function () { return new Person(); }; return $x;': 'Post',
        '$f = function () { return new Person(); };': '',
        '// return new Post();\n return $arg;': '',
        "return 'return new Post();' ;": 'string',
        '$x = new Post(); $x = $arg->thing(); return $x;': '',
      });
    });

    it('fills in what a declaration leaves open, and trusts it otherwise', () => {
      addPhp('Box', `class Box extends DataObject {
        public function getOpen(): DataList { return Post::get(); }
        public function getVague(): mixed { return new Post(); }
        public function getClear(): Person { return $this->whatever(); }
        public function getText(): string { return new Post(); }
        private static $casting = ['Cast' => 'HTMLText'];
        public function Cast() { return 'x'; }
      }`);
      const types = ['Open', 'Vague', 'Clear', 'Text', 'Cast'].map((n) => hint(`$${n}`, 'app/templates/Box.ss'));
      assert.deepStrictEqual(types, ['Post[]', 'Post', 'Person', 'string', 'HTMLText']);
    });

    it('knows $this in a trait and the owner in an extension', () => {
      addPhp('Parts', `trait Part { public function getSelf() { return $this; } }
        class Ext { public function getMine() { return $this->owner->Owner(); } public function getIt() { return $this->getOwner(); } }
        class Box extends DataObject {
          use Part;
          private static $extensions = [Ext::class];
          private static $has_one = ['Owner' => Person::class];
        }`);
      const types = ['Self', 'Mine', 'It'].map((n) => hint(`$${n}`, 'app/templates/Box.ss'));
      assert.deepStrictEqual(types, ['Box', 'Person', 'Box']);
    });

    it('is used by completion and hover, but never for a warning', () => {
      const box = 'app/templates/Box.ss';
      returns('return $this->Items();');
      assert.ok(complete('<% loop $Thing %>$|<% end_loop %>', box).has('Heading'));
      assert.deepStrictEqual(unknown('<% loop $Thing %>$Heading $Heding $Writer.Nmae<% end_loop %>', box), []);
      assert.deepStrictEqual(unknown('$Owner.Nmae', box), ['Nmae'], 'declared types still count');
      const script = open(box, '<script>var a = "$Thing.First.Writer.Name";</script>').document;
      assert.deepStrictEqual(runDiagnostics(script, project).filter((d) => d.code === 'SS_W004'), []);
      const { document, filePath } = open(box, '$Thing');
      const hover = provideSilverStripeHover(document, document.positionAt(2), filePath, project)!;
      assert.match((hover.contents as { value: string }).value, /list of App\\Model\\Post/);
      returns('return $arg ? new Post() : $arg->other();');
      assert.deepStrictEqual(unknown('$Thing.Nope', box), []);
    });

    it('does not take docblock placeholders and pseudo-types for classes', () => {
      addPhp('Box', `/** @template TItem of DataObject */
        class Box extends DataObject {
          /** @return T */ public function getOne() { return new Post(); }
          /** @return TItem|null */ public function getTwo($a) { return $a; }
          /** @return class-string<T> */ public function getThree($a) { return $a; }
          /** @return DataList<TItem> */ public function getFour() { return Post::get(); }
          /** @return positive-int */ public function getFive($a) { return $a; }
          /** @return non-empty-array<Post> */ public function getSix($a) { return $a; }
          /** @return array<int, array{Value: string, Uses: int}> */ public function getSeven($a) { return $a; }
        }`);
      const types = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'].map((n) => hint(`$${n}`, 'app/templates/Box.ss'));
      assert.deepStrictEqual(types, ['Post', '', 'string', 'Post[]', 'int', 'Post[]', '']);
    });

    it('follows a changed file', () => {
      assert.strictEqual(returns('return new Post();'), 'Post');
      assert.strictEqual(returns('return new Person();'), 'Person');
    });
  });

  describe('customise()', () => {
    const CARD = 'app/templates/App/Card.ss';
    /**
     * The hints for `$A` and `$B` in a template rendered by this method body.
     *
     * @param {string} body - Code of the method, which renders `App/Card`.
     * @param {string} rest - Other members of the class.
     * @returns {string[]} The two types as shown.
     */
    const given = (body: string, rest = ''): string[] => {
      addPhp('Shelf', `class Shelf extends DataObject { public function Card($arg = null) { ${body} } ${rest} }`);
      return [hint('$A', CARD), hint('$B', CARD)];
    };
    // What most ways of passing the same data should lead to.
    const both = ['Post', 'string'];

    it('gives its data to the template it renders', () => {
      for (const body of [
        "return $this->customise(['A' => new Post(), 'B' => 'x'])->renderWith('App/Card');",
        "return $this->customise(array('A' => new Post(), 'B' => 'x'))->renderWith(['Nope', 'App/Card']);",
        "return $this\n  ->customise([\n    'A' => new Post(), // one\n    'B' => 'x',\n  ])\n  ->renderWith('App/Card');",
        "return $this->customise(ArrayData::create(['A' => new Post(), 'B' => 'x']))->renderWith('App/Card');",
        "return $this->customise(new ArrayData(['A' => new Post(), 'B' => 'x']))->renderWith('App/Card');",
        "return $this->customise(['A' => new Post()])->customise(['B' => 'x'])->renderWith('App/Card');",
        "return $this->renderWith('App/Card', ['A' => new Post(), 'B' => 'x']);",
        "return ArrayData::create(['A' => new Post(), 'B' => 'x'])->renderWith('App/Card');",
        "$data = ['A' => new Post()]; $data['B'] = 'x'; return $this->customise($data)->renderWith('App/Card');",
        "$data = ['A' => new Post()]; if ($arg) { $data['B'] = 'x'; } return $this->customise($data)->renderWith('App/Card');",
        "$c = $this->customise(['A' => new Post(), 'B' => 'x']); return $c->renderWith('App/Card');",
        "$html = $this->customise(['A' => new Post(), 'B' => 'x'])->renderWith('App/Card'); return $html;",
        "return $this->customise(array_merge($arg, ['A' => new Post()], ['B' => 'x']))->renderWith('App/Card');",
        "return $this->customise(['A' => new Post()] + ['B' => 'x'])->renderWith('App/Card');",
        "return $this->customise([...$arg, ...['A' => new Post()], 'B' => 'x'])->renderWith('App/Card');",
        "$A = new Post(); $B = 'x'; return $this->customise(compact('A', 'B'))->renderWith('App/Card');",
      ]) {
        assert.deepStrictEqual(given(body), both, body);
      }
    });

    it('follows helper methods', () => {
      assert.deepStrictEqual(
        given(
          "return $this->customise($this->data())->renderWith('App/Card');",
          "private function data(): array { return ['A' => new Post(), 'B' => 'x']; }"
        ),
        both
      );
    });

    it('offers names whose type is unknown, and combines several calls', () => {
      given("$this->customise(['A' => $arg])->renderWith('App/Card'); $this->customise(['A' => 1, 'B' => 2])->renderWith('App/Other');");
      assert.strictEqual(complete('$|', CARD).get('A'), 'Shelf::Card()');
      assert.ok(!complete('$|', CARD).has('B'), 'belongs to another template');
      assert.deepStrictEqual(
        given("$arg ? $this->customise(['A' => new Post()])->renderWith('App/Card') : $this->customise(['A' => new Person()])->renderWith('App/Card');"),
        ['mixed', '']
      );
    });

    it('is mixed when several places give a name and do not agree on its type', () => {
      /**
       * The hints when two calls give `$A` a value each.
       *
       * @param {string} a - First value, in PHP.
       * @param {string} b - Second value.
       * @returns {string[]} The hints for `$A` and `$B`.
       */
      const twice = (a: string, b: string): string[] =>
        given(`$this->customise(['A' => ${a}])->renderWith('App/Card'); $this->customise(['A' => ${b}])->renderWith('App/Card');`);
      assert.deepStrictEqual(twice('new Post()', 'Post::get()->first()'), ['Post', '']);
      assert.deepStrictEqual(twice('Post::get()', 'Post::get()->limit(1)'), ['Post[]', '']);
      assert.deepStrictEqual(twice('Post::get()', '[]'), ['Post[]', '']);
      assert.deepStrictEqual(twice("'x'", "'y'"), ['string', '']);
      assert.deepStrictEqual(twice('true', 'false'), ['bool', '']);
      assert.deepStrictEqual(twice("'x'", '1'), ['mixed', '']);
      assert.deepStrictEqual(twice('new Post()', "'x'"), ['mixed', '']);
      assert.deepStrictEqual(twice("'x'", '[]'), ['mixed', '']);
      assert.deepStrictEqual(twice('Post::get()', 'Person::get()'), ['mixed', '']);
      assert.deepStrictEqual(twice('new Post()', '$arg'), ['mixed', '']);
      assert.deepStrictEqual(twice('$arg', '$arg'), ['mixed', '']);
      assert.deepStrictEqual(twice('Post::get()', 'new Post()'), ['mixed', ''], 'a list or one item');
      assert.deepStrictEqual(twice('new Post()', 'null'), ['Post', '']);
      assert.deepStrictEqual(twice('null', 'null'), ['', '']);
      twice('new Post()', 'new Person()');
      const members = complete('$A.|', CARD);
      assert.ok(members.has('Heading') && members.has('Bio'), 'offers the members of both');
      assert.strictEqual(complete('$|', CARD).get('A'), 'mixed - Shelf::Card()');
      assert.deepStrictEqual(unknown('$A.Heding', CARD), []);
      const source = '<%-- @var string $A --%>$A';
      const { document, filePath } = open(CARD, source);
      const hover = provideSilverStripeHover(document, document.positionAt(source.length), filePath, project)!;
      assert.ok(!JSON.stringify(hover.contents).includes('mixed'), 'a comment decides');
      assert.deepStrictEqual(given("return $this->customise(['A' => $arg])->renderWith('App/Card');"), ['', ''], 'only one place');
    });

    it('replaces a member of the class with the same name', () => {
      addPhp('Shelf', `class Shelf extends DataObject {
        private static $db = ['A' => 'Varchar'];
        public function Card() { return $this->customise(['A' => new Post()])->renderWith('App/Card'); }
      }`);
      assert.strictEqual(hint('$A', CARD), 'Post');
    });

    it('goes to the key in PHP, and says where it is from', () => {
      given("\nreturn $this->customise([\n'A' => new Post(),\n])->renderWith('App/Card');");
      const { document, filePath } = open(CARD, '$A');
      assert.deepStrictEqual(findDefinitions('$A', 1, filePath, project).map(at), ['app/src/Shelf.php:7']);
      const hover = provideSilverStripeHover(document, document.positionAt(1), filePath, project)!;
      assert.match((hover.contents as { value: string }).value, /Given to this template by `Shelf::Card\(\)`[\s\S]*App\\Model\\Post/);
      assert.strictEqual(complete('$|', CARD).get('A'), 'Post - Shelf::Card()');
      assert.ok(complete('$A.|', CARD).has('Heading'));
      assert.deepStrictEqual(unknown('$A.Heading $A.Heding $Nope', CARD), ['Nope']);
    });

    it('gives what an action returns to the templates of its page', () => {
      addPhp('NewsPage', `class NewsPage extends Page {}
        class NewsPageController extends PageController {
          private static $allowed_actions = ['results', 'view' => '->canView'];
          public function index() { return ['Title' => 1, 'FromIndex' => new Post()]; }
          public function results() { return $this->customise(['Results' => Post::get()]); }
          public function view() { return $this->helper(); }
          private function helper() { return $this->customise(['Viewed' => new Person()]); }
          public function notAnAction() { return ['Internal' => 1]; }
        }`);
      const page = 'app/templates/Layout/NewsPage.ss';
      const results = 'app/templates/Layout/NewsPage_results.ss';
      const names = ['Title', 'FromIndex', 'Results', 'Viewed', 'Internal'];
      assert.deepStrictEqual(names.map((n) => hint(`$${n}`, page)), ['Varchar', 'Post', 'Post[]', 'Person', '']);
      assert.deepStrictEqual(names.map((n) => hint(`$${n}`, results)), ['Varchar', '', 'Post[]', '', '']);
    });

    it('covers a template whose name is worked out at runtime', () => {
      addPhp('Shelf', `class Shelf extends DataObject {
        public function one() { return $this->customise(['A' => new Post()])->renderWith($this->pick()); }
        public function two($other) { return $other->customise(['B' => 1])->renderWith($this->pick()); }
      }`);
      const file = 'app/templates/Shelf.ss';
      assert.deepStrictEqual([hint('$A', file), hint('$B', file)], ['Post', '']);
    });

    it('leaves out what the framework gives to templates of its own', () => {
      project.php.addFile(path.join(SITE, 'vendor/x/Base.php'), `<?php namespace SilverStripe\\X;
        class Base { public function f() { return $this->customise(['Internal' => 1])->renderWith($this->pick()); } }`);
      addPhp('Shelf', 'class Shelf extends \\SilverStripe\\X\\Base {}');
      assert.ok(!complete('$|', 'app/templates/Shelf.ss').has('Internal'));
    });

    it('reaches includes, which have it without being passed it', () => {
      given("return $this->customise(['A' => new Post()])->renderWith('App/Card');");
      project.templates.set(path.join(SITE, CARD), '<% include Outer X=$A %>');
      project.templates.set(path.join(SITE, 'app/templates/Includes/Outer.ss'), '<% include Inner %>');
      assert.strictEqual(hint('$A', 'app/templates/Includes/Outer.ss'), 'Post');
      const inner = 'app/templates/Includes/Inner.ss';
      assert.deepStrictEqual([hint('$A', inner), complete('$|', inner).has('X')], ['Post', false]);
      const source = '<p>$A.Heading</p>';
      const range = { start: 0, end: source.length };
      const { filePath } = open(CARD, source);
      const { replacement } = extractInclude(source, filePath, range, 'Line', project.model, DEFAULTS.extractInclude);
      assert.strictEqual(replacement, '<% include Line %>');
    });

    it('can be described by @var, which decides the type', () => {
      given("return $this->customise(['A' => $arg])->renderWith('App/Card');");
      assert.strictEqual(hint('<%-- @var Person $A --%>$A', CARD), 'Person');
    });
  });
});
