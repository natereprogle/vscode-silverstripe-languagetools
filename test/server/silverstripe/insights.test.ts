/**
 * insights.test.ts
 *
 * What the extension shows about a project: inlay hints, links, references,
 * the outline, the template map and translations.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import type { CodeLens, DocumentSymbol, InlayHintLabelPart, Location } from 'vscode-languageserver/node';

import type { Project } from '../../../src/server/features/indexer/project';
import { parseTranslations } from '../../../src/server/features/indexer/translationIndex';
import { getPhpLenses, getTemplateLenses } from '../../../src/server/features/silverstripe/codeLens';
import { provideSilverStripeCompletions } from '../../../src/server/features/silverstripe/completion';
import { findDefinitions } from '../../../src/server/features/silverstripe/definition';
import { provideSilverStripeHover } from '../../../src/server/features/silverstripe/hover';
import { getInlayHints } from '../../../src/server/features/silverstripe/inlayHints';
import { findPhpReferences, findTemplateReferences } from '../../../src/server/features/silverstripe/references';
import { getDocumentSymbols, getWorkspaceSymbols } from '../../../src/server/features/silverstripe/symbols';
import { getTemplateMap } from '../../../src/server/features/silverstripe/templateMap';
import { at, indexSite, open, SITE } from '../site';

const PAGE = 'app/templates/Page.ss';
/**
 * Text of a file in the fixture site.
 *
 * @param {string} file - Path below the site.
 * @returns {string} Its text.
 * @throws {Error} If it does not exist.
 */
const read = (file: string): string => fs.readFileSync(path.join(SITE, file), 'utf-8');

describe('project insights', () => {
  let project: Project;
  before(async () => {
    project = await indexSite();
  });

  describe('inlay hints', () => {
    /**
     * The source with its hints written in.
     *
     * @param {string} source - Template source.
     * @param {{}} changes - Settings that differ from the defaults.
     * @param {string} file - Path of the template.
     * @returns {string} The source as an editor would show it.
     */
    const hinted = (source: string, changes = {}, file = PAGE): string => {
      const { document, filePath } = open(file, source);
      const range = { start: document.positionAt(0), end: document.positionAt(source.length) };
      const settings = { loops: true, conditions: true, variables: false, ...changes };
      return getInlayHints(document, range, filePath, project, settings)
        // From the end, so that earlier offsets stay right.
        .reverse()
        .reduce((text, { position, label }) => {
          const offset = document.offsetAt(position);
          const shown = (label as InlayHintLabelPart[]).map((p) => p.value).join('');
          return text.slice(0, offset) + shown + text.slice(offset);
        }, source);
    };

    it('shows the item of a loop and the object of a with', () => {
      assert.strictEqual(
        hinted('<% loop $Related %><% with $Author %><% loop $Posts %><% end_loop %><% end_with %><% end_loop %>'),
        '<% loop $Related: Page %><% with $Author: Person %><% loop $Posts: Post %><% end_loop %><% end_with %><% end_loop %>'
      );
    });

    it('shows types in conditions', () => {
      assert.strictEqual(
        hinted("<% if $Author && $Title == 'a' %><% else_if $Summary %><% else_if $Author.Posts %><% end_if %>"),
        "<% if $Author: Person && $Title: Varchar == 'a' %><% else_if $Summary: string %><% else_if $Author.Posts: Post[] %><% end_if %>"
      );
    });

    it('shows types for names without a $', () => {
      assert.strictEqual(
        hinted('<% if Author && not $Title %><% loop Related %><% end_loop %><% end_if %>'),
        '<% if Author: Person && not $Title: Varchar %><% loop Related: Page %><% end_loop %><% end_if %>'
      );
    });

    it('shows nothing when the type is unknown', () => {
      const source = '<% if $Nope %><% loop $Nope %><% end_loop %><% end_if %>';
      assert.strictEqual(hinted(source), source);
    });

    it('can be turned on and off by kind', () => {
      const source = '<% loop $Related %>$Title<% if $Author %><% end_if %><% end_loop %>';
      assert.strictEqual(hinted(source, { loops: false, conditions: false }), source);
      assert.match(hinted(source, { variables: true }), />\$Title: Varchar</);
    });

    it('links to the class', () => {
      const { document, filePath } = open(PAGE, '<% if $Author %><% end_if %>');
      const range = { start: document.positionAt(0), end: document.positionAt(20) };
      const [hint] = getInlayHints(document, range, filePath, project, { loops: true, conditions: true, variables: false });
      assert.strictEqual(at((hint.label as InlayHintLabelPart[])[1].location!), 'app/src/Model/Person.php:11');
    });
  });

  /**
   * Links as text.
   *
   * @param {CodeLens[]} lenses - The links.
   * @returns {string[]} The line, from 1, and title of each.
   */
  const titles = (lenses: CodeLens[]) => lenses.map((l) => `${l.range.start.line + 1}: ${l.command!.title}`);

  describe('links', () => {
    it('shows what renders and includes a template', () => {
      /**
       * The links above a template of the site.
       *
       * @param {string} file - Path below the site.
       * @returns {string[]} As {@link titles}.
       */
      const lenses = (file: string) => {
        const { document, filePath } = open(file, read(file));
        return titles(getTemplateLenses(document, filePath, project));
      };
      assert.deepStrictEqual(lenses(PAGE), ['1: Rendered by PageController, Page']);
      assert.deepStrictEqual(lenses('app/templates/App/ProfileCard.ss'), ['1: Rendered by Person']);
      assert.deepStrictEqual(lenses('app/templates/Includes/PersonBox.ss'), ['1: Included in 1 template']);
      assert.deepStrictEqual(lenses('themes/simple/templates/Includes/Footer.ss'), []);
    });

    it('shows where PHP is used, on the lines being edited', () => {
      const file = 'app/src/Model/Person.php';
      /**
       * The links in the PHP file when it has this text.
       *
       * @param {string} source - Its text, which may be unsaved.
       * @returns {CodeLens[]} The links.
       */
      const lensesOf = (source: string) => {
        const { document, filePath } = open(file, source, 'php');
        return getPhpLenses(document, filePath, project);
      };
      const lenses = lensesOf(read(file));
      assert.deepStrictEqual(titles(lenses), ['11: Renders 2 templates', '15: Used in 3 templates', '18: Used in 1 template']);
      assert.deepStrictEqual((lenses[2].command!.arguments![2] as Location[]).map(at), ['app/templates/Includes/PersonBox.ss:3']);
      assert.strictEqual(lensesOf(read(file).replace('<?php', '<?php\n\n'))[0].range.start.line, 12);
    });
  });

  describe('references', () => {
    /**
     * References to what is under the cursor.
     *
     * @param {string} file - Path of the template.
     * @param {string} marked - Source with `|` at the cursor.
     * @param {Map<string, string>} live - Unsaved text of open templates, by path.
     * @returns {string[]} Their locations, sorted.
     */
    const references = (file: string, marked: string, live = new Map<string, string>()): string[] => {
      const { filePath } = open(file, '');
      return findTemplateReferences(marked.replace('|', ''), marked.indexOf('|'), filePath, project, live).map(at).sort();
    };

    it('finds a member in every template, whatever it is reached through', () => {
      assert.deepStrictEqual(references(PAGE, '$Author.Na|me'), [
        'app/templates/App/Model/Person.ss:1',
        'app/templates/App/ProfileCard.ss:1',
        'app/templates/Includes/PersonBox.ss:2',
      ]);
      assert.deepStrictEqual(references(PAGE, '<% loop $Rel|ated %><% end_loop %>'), ['app/templates/Page.ss:2']);
    });

    it('finds includes', () => {
      assert.deepStrictEqual(references(PAGE, '<% include Person|Box %>'), ['app/templates/Page.ss:4']);
    });

    it('uses unsaved text', () => {
      const live = new Map([[path.join(SITE, PAGE), '\n\n<% include PersonBox %>$Related']]);
      assert.deepStrictEqual(references(PAGE, '<% include Person|Box %>', live), ['app/templates/Page.ss:3']);
      assert.deepStrictEqual(references(PAGE, '$Rel|ated', live), ['app/templates/Page.ss:3']);
    });

    it('keeps arguments and unknown names to their template', () => {
      assert.deepStrictEqual(references('app/templates/Includes/PersonBox.ss', '$Head|ing\n<% loop $Posts %>$Heading<% end_loop %>\n$Heading'), [
        'app/templates/Includes/PersonBox.ss:1',
        'app/templates/Includes/PersonBox.ss:3',
      ]);
    });

    it('works from the PHP declaration', () => {
      const file = 'app/src/PageController.php';
      const { document, filePath } = open(file, read(file), 'php');
      const offset = document.getText().indexOf('getRelated') + 3;
      assert.deepStrictEqual(findPhpReferences(document, offset, filePath, project, new Map()).map(at), ['app/templates/Page.ss:2']);
      assert.deepStrictEqual(findPhpReferences(document, 0, filePath, project, new Map()), []);
    });
  });

  describe('outline', () => {
    it('nests blocks and includes', () => {
      /**
       * The names in an outline, with children in a list after their parent.
       *
       * @param {DocumentSymbol[]} symbols - The symbols.
       * @returns {unknown[]} The nested names.
       */
      const shape = (symbols: DocumentSymbol[]): unknown[] =>
        symbols.map((s) => (s.children?.length ? [s.name, shape(s.children)] : s.name));
      const { document } = open(PAGE, '<% if $A %><% include B C=1 %><% else %><% loop $D %><% end_loop %><% end_if %><% include E %><% with $F %>');
      assert.deepStrictEqual(shape(getDocumentSymbols(document)), [
        ['if $A', ['include B', 'loop $D']],
        'include E',
        'with $F',
      ]);
    });

    it('finds templates by name', () => {
      /**
       * Templates found by Go to Symbol.
       *
       * @param {string} query - What is typed.
       * @returns {string[]} Their names.
       */
      const names = (query: string) => getWorkspaceSymbols(query, project.templates).map((s) => s.name);
      assert.deepStrictEqual(names('prsbox'), ['PersonBox']);
      assert.deepStrictEqual(names('App\\Prof'), ['App/ProfileCard']);
      assert.ok(names('').length > 5);
    });
  });

  it('maps templates to classes and includes, and finds unused ones', () => {
    const { templates } = getTemplateMap(project);
    const page = templates.find((t) => t.name === 'Page' && t.type === 'main')!;
    assert.deepStrictEqual(page.renderedBy, ['PageController', 'Page']);
    assert.deepStrictEqual(page.includes.map((i) => [i.name, i.uris.length]), [['PersonBox', 1]]);
    assert.deepStrictEqual(templates.filter((t) => t.isUnused).map((t) => t.name), ['Footer']);
    assert.ok(!templates.some((t) => t.uri.includes('/vendor/')));
  });

  it('does not call a template unused when PHP mentions it', async () => {
    const other = await indexSite();
    /**
     * Templates that the map calls unused.
     *
     * @returns {string[]} Their names.
     */
    const unused = () => getTemplateMap(other).templates.filter((t) => t.isUnused).map((t) => t.name);
    other.templates.set(path.join(SITE, 'app/templates/Email/Welcome.ss'), '');
    assert.deepStrictEqual(unused(), ['Email/Welcome', 'Footer']);
    other.php.addFile(path.join(SITE, 'app/src/Mail.php'), "<?php class Mail { const T = ['template' => 'Email/Welcome']; }");
    assert.deepStrictEqual(unused(), ['Footer']);
  });

  describe('translations', () => {
    /**
     * What is offered at the cursor in the page.
     *
     * @param {string} marked - Source with `|` at the cursor.
     * @returns {CompletionItem[]} The items, or an empty list.
     */
    const complete = (marked: string) => {
      const { document, filePath } = open(PAGE, marked.replace('|', ''));
      return provideSilverStripeCompletions(document, document.positionAt(marked.indexOf('|')), filePath, project)?.items ?? [];
    };

    it('completes keys with their text', () => {
      const items = complete('<%t Pa| %>');
      assert.strictEqual(items.find((i) => i.label === 'Page.GREETING')?.detail, 'Hello {name}');
      assert.ok(items.some((i) => i.label === 'SilverStripe\\Security\\Member.HELLO'));
    });

    it('shows every language, the chosen one first', () => {
      const { document, filePath } = open(PAGE, '<%t Page.GREETING %>');
      const hover = provideSilverStripeHover(document, { line: 0, character: 8 }, filePath, project, 'de');
      assert.match((hover!.contents as { value: string }).value, /`de`: Hallo \{name\}\n- `en`: Hello/);
    });

    it('goes to the key', () => {
      /**
       * Where a translation key leads to.
       *
       * @param {string} source - Template source with the key at offset 8.
       * @param {string} locale - The preferred language.
       * @returns {string[]} The locations.
       */
      const go = (source: string, locale?: string) =>
        findDefinitions(source, 8, path.join(SITE, PAGE), project, locale).map(at);
      assert.deepStrictEqual(go('<%t Page.GREETING %>'), ['app/lang/en.yml:3']);
      assert.deepStrictEqual(go('<%t Page.GREETING %>', 'de_AT'), ['app/lang/de.yml:3']);
      assert.deepStrictEqual(go('<%t Page.POSTS %>'), ['app/lang/en.yml:5', 'app/lang/en.yml:6']);
    });

    it('only reads the chosen language from packages', () => {
      const found = project.translations.find('SilverStripe\\Security\\Member.HELLO', 'fr');
      assert.deepStrictEqual(found.map((t) => t.locale), ['en']);
    });

    it('writes <%t without a space, which SilverStripe requires', () => {
      for (const marked of ['<% | %>', '<% t| %>', '<%t|']) {
        const item = complete(marked).find((i) => i.label === 't')!;
        const edit = item.textEdit as { range: { start: { character: number } }; newText: string };
        // Right after `<%`, so that a space already typed is replaced.
        assert.strictEqual(edit.range.start.character, 2, marked);
        assert.match(edit.newText, /^t /);
      }
      const labels = complete('<% |').map((i) => i.label);
      for (const name of ['require themedCSS', 'require themedJavascript', 'base_tag']) {
        assert.ok(labels.includes(name), name);
      }
    });

    it('reads the YAML that language files use', () => {
      const yaml = [
        '# comment',
        'en_GB:',
        "  App\\Page:",
        "    A: 'It''s: fine' # note",
        '    "B": "Line\\nbreak"',
        '    C: plain text # note',
        '    D: >',
        '      folded',
        '      text',
        "    E: 'two",
        "      lines'",
        '  Next.Key:',
        '    F: last',
      ].join('\r\n');
      assert.deepStrictEqual(
        parseTranslations(yaml, 'x').map((t) => [t.key, t.text, t.line]),
        [
          ['App\\Page.A', "It's: fine", 3],
          ['App\\Page.B', 'Line\nbreak', 4],
          ['App\\Page.C', 'plain text', 5],
          ['App\\Page.D', 'folded text', 6],
          ['App\\Page.E', 'two lines', 9],
          ['Next.Key.F', 'last', 12],
        ]
      );
    });
  });
});
