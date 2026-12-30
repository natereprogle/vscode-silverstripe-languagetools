/**
 * navigation.test.ts — moving between templates and PHP, template names in
 * PHP, and what hover says to people who look closely.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import type { MarkupContent } from 'vscode-languageserver/node';

import { renderCalls } from '../../../src/server/features/indexer/phpParser';
import { Project } from '../../../src/server/features/indexer/project';
import { provideSilverStripeHover } from '../../../src/server/features/silverstripe/hover';
import { completeTemplateName, findRenderedTemplates } from '../../../src/server/features/silverstripe/phpTemplates';
import { findRelatedFiles } from '../../../src/server/features/silverstripe/relatedFiles';
import { at, indexSite, open } from '../site';

const read = (file: string): string => fs.readFileSync(file, 'utf-8');

describe('templates and PHP', () => {
  let project: Project;
  before(async () => {
    project = await indexSite();
  });

  /** `|` marks the cursor. */
  function php(marked: string, file = 'app/src/New.php') {
    const offset = marked.indexOf('|');
    const { document, filePath } = open(file, marked.replace('|', ''), 'php');
    return { document, filePath, offset, position: document.positionAt(offset) };
  }

  describe('completion in PHP', () => {
    const complete = (marked: string) => {
      const { document, position } = php(`<?php\n${marked}`);
      const list = completeTemplateName(document, position, project);
      return list && { document, items: list.items };
    };
    const labels = (marked: string) => complete(marked)?.items.map((i) => i.label) ?? null;

    it('offers names as PHP needs them', () => {
      const names = labels("$x->renderWith('|')")!;
      assert.ok(names.includes('App/ProfileCard') && names.includes('Page'), JSON.stringify(names));
      assert.ok(names.includes('Includes/PersonBox'));
      assert.ok(!names.includes('PersonBox'), 'an include needs its folder');
      assert.ok(labels("$x->renderWith(['Page', '|'])")!.includes('Page'));
      assert.ok(labels("$x->setTemplate('|")!.includes('Page'), 'before the quote is closed');
      assert.ok(labels("new SSViewer(\"|\")")!.includes('Page'));
      assert.ok(labels("$x->renderWith([\n  'Page',\n  $a,\n  '|'\n])")!.includes('Page'));
    });

    it('replaces the whole name and keeps its separator', () => {
      const { document, items } = complete("$x->renderWith('App\\\\Pro|file')")!;
      const edit = items.find((i) => i.label === 'App/ProfileCard')!.textEdit!;
      assert.strictEqual(edit.newText, 'App\\\\ProfileCard');
      assert.strictEqual('range' in edit && document.getText(edit.range), 'App\\\\Profile');
    });

    it('stays out of everything else', () => {
      for (const code of [
        "$x->renderWith('Page', ['|'])",
        "$x->renderWith('Page', '|')",
        "$x->renderWith(['Page'], ['|'])",
        "$x->other('|')",
        "$x->renderWith($this->pick('|'))",
        "// $x->renderWith('|')",
        "'|'",
        '$x->renderWith(|)',
      ]) {
        assert.strictEqual(labels(code), null, code);
      }
    });
  });

  it('goes from a name in PHP to its files', () => {
    const go = (marked: string): string[] => {
      const { document, offset } = php(`<?php\n${marked}`);
      return findRenderedTemplates(document.getText(), offset, project).map(at);
    };
    assert.deepStrictEqual(go("$x->renderWith('App/Prof|ileCard')"), ['app/templates/App/ProfileCard.ss:1']);
    assert.deepStrictEqual(go("$x->renderWith(['Nope', 'Pa|ge'])"), [
      'app/templates/Page.ss:1',
      'app/templates/Layout/Page.ss:1',
    ]);
    assert.deepStrictEqual(go("$x->renderWith('Includes/Person|Box')"), ['app/templates/Includes/PersonBox.ss:1']);
    assert.deepStrictEqual(go("$x->other('Pa|ge')"), []);
  });

  it('reads calls with their offsets', () => {
    const source = "<?php $a->renderWith(['A\\\\B', 'C'], ['D' => 'E']);";
    const [call] = renderCalls(source);
    assert.deepStrictEqual(call.names.map((n) => [n.name, source.slice(n.start, n.end)]), [
      ['A/B', 'A\\\\B'],
      ['C', 'C'],
    ]);
    assert.deepStrictEqual([call.method, call.isList, call.isFixed], ['renderWith', true, true]);
  });

  describe('go to the other side', () => {
    const related = (file: string, language: string, marked = `|${read(open(file, '').filePath)}`) => {
      const offset = marked.indexOf('|');
      const { document, filePath } = open(file, marked.replace('|', ''), language);
      return findRelatedFiles(document, document.positionAt(offset), filePath, project, read).map(
        (f) => `${f.label} ${f.description}${f.position ? `:${f.position.line + 1}` : ''}`
      );
    };

    it('goes from a template to the PHP that renders it', () => {
      assert.deepStrictEqual(related('app/templates/Layout/Page.ss', 'silverstripe'), [
        'PageController app/src/PageController.php:3',
        `Page app/src/Page.php:${read(open('app/src/Page.php', '').filePath).split('\n').findIndex((l) => /^class/.test(l)) + 1}`,
      ]);
    });

    it('goes to the line that names the template', () => {
      const line = read(open('app/src/Model/Person.php', '').filePath).split('\n').findIndex((l) => l.includes('renderWith'));
      assert.deepStrictEqual(related('app/templates/App/ProfileCard.ss', 'silverstripe'), [
        `Person app/src/Model/Person.php:${line + 1}`,
      ]);
    });

    it('goes from an include to what includes it', () => {
      assert.deepStrictEqual(related('app/templates/Includes/PersonBox.ss', 'silverstripe'), [
        'Page.ss app/templates/Page.ss:4',
      ]);
    });

    it('goes from a class to its templates', () => {
      assert.deepStrictEqual(related('app/src/Model/Person.php', 'php').sort(), [
        'Person.ss app/templates/App/Model/Person.ss',
        'ProfileCard.ss app/templates/App/ProfileCard.ss',
      ]);
    });

    it("uses the parent's template when a class has none", async () => {
      const own = await indexSite();
      const source = '<?php\nclass HomePage extends Page {\n}';
      const { document, filePath } = open('app/src/HomePage.php', source, 'php');
      own.php.addFile(filePath, source);
      const files = findRelatedFiles(document, { line: 1, character: 0 }, filePath, own, read);
      assert.deepStrictEqual(files.map((f) => f.description).sort(), ['app/templates/Layout/Page.ss', 'app/templates/Page.ss']);
    });

    it('goes straight to a template named under the cursor', () => {
      const source = "<?php\nclass A {\n  function b() { return $this->renderWith('App/Pro|fileCard'); }\n}";
      assert.deepStrictEqual(related('app/src/A.php', 'php', source), ['ProfileCard.ss app/templates/App/ProfileCard.ss']);
    });

    it('finds nothing rather than guessing', () => {
      assert.deepStrictEqual(related('app/src/B.php', 'php', '<?php\n|class B {}'), []);
      assert.deepStrictEqual(related('app/src/C.php', 'php', '<?php\n|return 1;'), []);
      assert.deepStrictEqual(related('app/templates/Includes/Lonely.ss', 'silverstripe', '|'), []);
    });
  });

  describe('hover', () => {
    const hover = (marked: string): string => {
      const offset = marked.indexOf('|');
      const { document, filePath } = open('app/templates/Page.ss', marked.replace('|', ''));
      const found = provideSilverStripeHover(document, document.positionAt(offset), filePath, project);
      return (found!.contents as MarkupContent).value;
    };

    it('has something to say about too many scopes', () => {
      assert.match(hover('$Up.Up.Up.U|p.Title'), /all the way up/);
      assert.match(hover('$Top.T|op.Title'), /already at the top/);
    });

    it('is serious the rest of the time', () => {
      for (const source of ['$Up.U|p.Up.Title', '$T|op.Title', '$Up.T|op.Title', '$Up.Up.Up.Up.Titl|e', '$Top.Top.Titl|e']) {
        assert.doesNotMatch(hover(source), /all the way|already/, source);
      }
    });
  });
});
