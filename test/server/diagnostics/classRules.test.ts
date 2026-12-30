/**
 * classRules.test.ts
 *
 * The rules that need to know the class behind a template: unknown variables,
 * risky output, queries in loops, and missing translations.
 */

import * as assert from 'assert';
import * as path from 'path';
import type { Diagnostic } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { buildCodeActions } from '../../../src/server/features/diagnostics/codeActions';
import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import type { Project } from '../../../src/server/features/indexer/project';
import { DEFAULTS } from '../../../src/server/settings';
import { indexSite, open, SITE } from '../site';

const PAGE = 'app/templates/Page.ss';
const PERSON = 'app/templates/App/Model/Person.ss';

describe('rules that use the PHP index', () => {
  let project: Project;
  beforeEach(async () => {
    project = await indexSite();
  });

  /**
   * Diagnostics with one code.
   *
   * @param {string} code - The code.
   * @param {string} source - Template source.
   * @param {string} file - Path of the template, which decides its class.
   * @returns {Diagnostic[]} Those diagnostics.
   */
  const diagnose = (code: string, source: string, file = PAGE): Diagnostic[] =>
    runDiagnostics(open(file, source).document, project).filter((d) => d.code === code);
  /**
   * The text each diagnostic is on.
   *
   * @param {string} code - The code to look for.
   * @param {string} source - Template source.
   * @param {string} file - Path of the template.
   * @returns {string[]} One text for each diagnostic.
   */
  const found = (code: string, source: string, file = PAGE): string[] =>
    diagnose(code, source, file).map((d) => open(file, source).document.getText(d.range));
  /**
   * Adds a PHP file to the index, without writing it to disk.
   *
   * @param {string} name - File name without `.php`.
   * @param {string} body - Code after `<?php`.
   * @returns {void} Nothing.
   */
  const addPhp = (name: string, body: string): void =>
    project.php.addFile(path.join(SITE, 'app/src', `${name}.php`), `<?php\n${body}`);
  /**
   * Applies a quick fix for the first diagnostic.
   *
   * @param {string} code - Code of the diagnostic.
   * @param {string} source - Template source.
   * @param {RegExp} title - Matches the title of the fix.
   * @param {string} file - Path of the template.
   * @returns {string} The source afterwards.
   * @throws {AssertionError} If no such fix is offered.
   */
  const fix = (code: string, source: string, title: RegExp, file = PAGE): string => {
    const { document } = open(file, source);
    const [diagnostic] = diagnose(code, source, file);
    const actions = buildCodeActions(
      { textDocument: document, range: diagnostic.range, context: { diagnostics: [diagnostic] } },
      document,
      { project, extractInclude: DEFAULTS.extractInclude }
    );
    const action = actions.find((a) => title.test(a.title));
    assert.ok(action, `no quick fix matching ${title} in ${actions.map((a) => a.title)}`);
    return TextDocument.applyEdits(document, action.edit!.changes![document.uri]);
  };

  describe('SS_H002 unknown variables', () => {
    const CODE = 'SS_H002';

    it('reports a misspelled name and suggests the right one', () => {
      const [diagnostic] = diagnose(CODE, '<h1>$Titel</h1>');
      assert.match(String(diagnostic.message), /"Titel" was not found on PageController or Page.*"Title"\?/);
      assert.strictEqual(fix(CODE, '<h1>$Titel</h1>', /Change/), '<h1>$Title</h1>');
    });

    it('checks conditions, includes, chains and nested scopes', () => {
      assert.deepStrictEqual(found(CODE, '<% if $Sumary %><% end_if %>'), ['Sumary']);
      assert.deepStrictEqual(found(CODE, '<% include PersonBox Heading=$Sumary %>'), ['Sumary']);
      assert.deepStrictEqual(found(CODE, '$Author.Nmae'), ['Nmae']);
      assert.deepStrictEqual(found(CODE, '<% loop $Related %>$Autor<% end_loop %>'), ['Autor']);
      assert.deepStrictEqual(found(CODE, '$Title.LimitCharacter(5)'), ['LimitCharacter']);
      assert.deepStrictEqual(found(CODE, '$Resized($Titel)'), ['Titel']);
    });

    it('accepts everything SilverStripe provides', () => {
      const source =
        '$Title $AuthorID $SiteConfig $baseHref $BaseHref $CurrentMember $Layout $SecurityID $Me $Top.Title ' +
        '<% loop $Related %>$Pos $Up.Title $Author.Greeting<% end_loop %> $Author.Badge $Author.Friends.Count';
      assert.deepStrictEqual(found(CODE, source), []);
    });

    it('ignores comments, strings and escaped dollars', () => {
      assert.deepStrictEqual(found(CODE, '<%-- $Titel --%>\\$Titel <% if $Title == "$Titel" %><% end_if %>'), []);
    });

    it('accepts names declared with @var, and offers to declare them', () => {
      assert.deepStrictEqual(found(CODE, '<%-- @var $Special --%>$Special'), []);
      assert.strictEqual(fix(CODE, '$Special', /Declare/), '<%-- @var $Special --%>\n$Special');
      assert.strictEqual(
        fix(CODE, '<%-- @used-by app/src/Page.php --%>\n$Special', /Declare/),
        '<%-- @used-by app/src/Page.php --%>\n<%-- @var $Special --%>\n$Special'
      );
    });

    it('says nothing when the class is unknown', () => {
      assert.deepStrictEqual(found(CODE, '$Whatever', 'app/templates/Includes/Loose.ss'), []);
      assert.deepStrictEqual(found(CODE, '$Summary.Whatever'), []);
    });

    it('says nothing when a class answers names at runtime', () => {
      addPhp('Magic', 'class Magic { public function __get($n) {} }');
      addPhp('MagicExtension', 'class MagicExtension { public function __call($n, $a) {} }');
      addPhp('UsesMagic', "class UsesMagic { private static $extensions = ['MagicExtension']; }");
      addPhp('Plain', 'class Plain { public function getOne() {} }');
      assert.deepStrictEqual(found(CODE, '$Missing', 'app/templates/Magic.ss'), []);
      assert.deepStrictEqual(found(CODE, '$Missing', 'app/templates/UsesMagic.ss'), []);
      assert.deepStrictEqual(found(CODE, '$Missing', 'app/templates/Plain.ss'), ['Missing']);
    });

    it('says nothing when a parent is not indexed', () => {
      // What `NotIndexed` offers is unknown, so nothing can be said to be missing.
      addPhp('Orphan', 'class Orphan extends \\Vendor\\NotIndexed {}');
      assert.deepStrictEqual(found(CODE, '$Missing', 'app/templates/Orphan.ss'), []);
    });

    it('respects customise() and data returned from actions', () => {
      addPhp('A', "class A { function go() { return $this->customise(['Known' => 1])->renderWith('A'); } }");
      addPhp('B', "class B { function go() { return $this->customise($data)->renderWith('B'); } }");
      addPhp('C', "class C { function go() { return $this->renderWith('C', $data); } }");
      addPhp('D', "class D { function index() { return ['FromAction' => 1]; } }");
      assert.deepStrictEqual(found(CODE, '$Known $Knwon', 'app/templates/A.ss'), ['Knwon']);
      assert.deepStrictEqual(found(CODE, '$Anything', 'app/templates/B.ss'), []);
      assert.deepStrictEqual(found(CODE, '$Anything', 'app/templates/C.ss'), []);
      assert.deepStrictEqual(found(CODE, '$FromAction $Other', 'app/templates/D.ss'), ['Other']);
    });

    it('says nothing when the template is rendered for another object', () => {
      addPhp('Uses', "class Uses { function go() { $form->setTemplate('Lent'); return $this->renderWith('Own'); } }");
      assert.deepStrictEqual(found(CODE, '$Legend', 'app/templates/Lent.ss'), []);
      assert.deepStrictEqual(found(CODE, '$Legend', 'app/templates/Own.ss'), ['Legend']);
    });

    it("knows a controller falls back to its page's members", () => {
      addPhp('PageController2', "class NewsPage extends Page {} class NewsPageController { function go() { return $this->renderWith('news-list'); } }");
      assert.deepStrictEqual(found(CODE, '$Title $Nope', 'app/templates/news-list.ss'), ['Nope']);
    });

    it('checks names written without a $', () => {
      assert.deepStrictEqual(found(CODE, '<% if Title && not Sumary %><% end_if %><% if $Title == Draft %><% end_if %>'), ['Sumary']);
    });

    it('accepts members of subclasses, which share the template', () => {
      addPhp('HomePage', "class HomePage extends Page { private static $db = ['Banner' => 'Varchar']; }");
      assert.deepStrictEqual(found(CODE, '<% if $Banner %><% end_if %>$Baner'), ['Baner']);
    });

    it('knows arguments are not passed on to nested includes', () => {
      // `Card` is included by `PersonBox`, which is given `Heading`.
      const card = 'app/templates/Includes/Card.ss';
      const box = path.join(SITE, 'app/templates/Includes/PersonBox.ss');
      project.templates.set(box, '$Heading $Name <% include Card %>');
      assert.deepStrictEqual(found(CODE, '$Heading $Name', card), ['Heading']);
      project.templates.set(box, '$Heading $Name <% include Card Heading=$Heading %>');
      assert.deepStrictEqual(found(CODE, '$Heading $Name', card), []);
    });

    it('passes @var on from a page, where it may describe customise() data', () => {
      const page = path.join(SITE, PAGE);
      project.templates.set(page, '<%-- @var $Extra --%><% include Card %>');
      assert.deepStrictEqual(found(CODE, '$Extra $Nope', 'app/templates/Includes/Card.ss'), ['Nope']);
    });

    it('says nothing in an include when one caller is unknown', () => {
      const box = 'app/templates/Includes/PersonBox.ss';
      assert.deepStrictEqual(found(CODE, '$Nmae', box), ['Nmae']);
      project.templates.set(path.join(SITE, 'app/templates/Mystery.ss'), '<% include PersonBox %>');
      assert.deepStrictEqual(found(CODE, '$Nmae', box), []);
    });
  });

  describe('SS_W004 risky output', () => {
    const CODE = 'SS_W004';

    it('reports text printed with .RAW, and removes it', () => {
      assert.deepStrictEqual(found(CODE, '<h1>$Title.RAW</h1>'), ['$Title.RAW']);
      assert.strictEqual(fix(CODE, '<h1>$Title.RAW</h1>', /Remove/), '<h1>$Title</h1>');
      assert.deepStrictEqual(found(CODE, '$Name $Bio.RAW $Bio', PERSON), []);
    });

    it('reports fields in scripts without .JS, and adds it', () => {
      /**
       * Puts code in a string in a script.
       *
       * @param {string} s - What goes between the quotes.
       * @returns {string} The template source.
       */
      const script = (s: string): string => `<script>var a = "${s}";</script>`;
      assert.deepStrictEqual(found(CODE, script('$Title')), ['$Title']);
      assert.strictEqual(fix(CODE, script('$Title'), /JS/), script('$Title.JS'));
      assert.strictEqual(fix(CODE, script('{$Title}'), /JS/), script('{$Title.JS}'));
      assert.strictEqual(fix(CODE, script('$Title.RAW'), /JS/), script('$Title.JS'));
      assert.strictEqual(fix(CODE, script('$Title.LimitCharacters(9)'), /JS/), script('$Title.LimitCharacters(9).JS'));
      assert.deepStrictEqual(found(CODE, script('$Bio'), PERSON), ['$Bio']);
      for (const safe of ['$Title.JS', '$ID', '$Created.Nice', '$Link', '$Summary', '$Unknown']) {
        assert.deepStrictEqual(found(CODE, script(safe)), [], safe);
      }
    });

    it('leaves conditions, JSON and script templates alone', () => {
      assert.deepStrictEqual(found(CODE, '<script><% if $Title %>1<% end_if %></script>'), []);
      assert.deepStrictEqual(found(CODE, '<script type="application/ld+json">"$Title"</script>'), []);
      assert.deepStrictEqual(found(CODE, '<script type="text/template">$Title</script>'), []);
      assert.deepStrictEqual(found(CODE, '<script type="module">$Title</script>'), ['$Title']);
    });
  });

  describe('SS_W005 missing translations', () => {
    const CODE = 'SS_W005';

    it('reports a key with no text and no default', () => {
      assert.deepStrictEqual(found(CODE, '<%t Page.NOPE %>'), ['Page.NOPE']);
      assert.deepStrictEqual(found(CODE, '<%t Page.NOPE name=$Title %>'), ['Page.NOPE']);
      assert.deepStrictEqual(found(CODE, '<%t Page.NOPE "Text" %><%t Page.NOPE \'Text\' %>'), []);
      assert.deepStrictEqual(found(CODE, '<%t Page.GREETING %><%t Page.POSTS count=2 %>'), []);
      assert.deepStrictEqual(found(CODE, '<%t SilverStripe\\Security\\Member.HELLO %>'), []);
    });
  });
});
