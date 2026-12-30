/**
 * extractInclude.test.ts
 *
 * "Extract to include" and "Create the missing include".  `[[` and `]]` mark
 * the selection.
 */

import * as assert from 'assert';
import * as path from 'path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import type { CreateFile, TextDocumentEdit } from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';

import { buildCodeActions } from '../../../src/server/features/diagnostics/codeActions';
import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import type { Project } from '../../../src/server/features/indexer/project';
import { getExtractOptions, runExtractInclude } from '../../../src/server/features/refactor/refactorActions';
import { DEFAULTS, type ExtractIncludeSettings } from '../../../src/server/settings';
import { indexSite, open, SITE } from '../site';

const PAGE = 'app/templates/Page.ss';
const PERSON = 'app/templates/App/Model/Person.ss';

describe('creating includes', () => {
  let project: Project;
  before(async () => {
    project = await indexSite();
  });

  /**
   * The default settings with some changed.
   *
   * @param {Partial<ExtractIncludeSettings>} changes - Those that differ.
   * @returns {ExtractIncludeSettings} The settings.
   */
  const settings = (changes: Partial<ExtractIncludeSettings> = {}): ExtractIncludeSettings => ({
    ...DEFAULTS.extractInclude,
    ...changes,
  });
  /**
   * A path below the site, with `/`.
   *
   * @param {string} p - Full path.
   * @returns {string} The relative path.
   */
  const relative = (p: string): string => path.relative(SITE, p).split(path.sep).join('/');

  /**
   * Opens a template with a selection.
   *
   * @param {string} file - Path below the site.
   * @param {string} marked - Source with the selection between `[[` and `]]`.
   * @returns {{ document: TextDocument; filePath: string; range: { start: Position; end: Position; }; }}
   *   The document, its path and the selected range.
   */
  function select(file: string, marked: string) {
    const from = marked.indexOf('[[');
    // Two less, because `[[` is removed.
    const to = marked.indexOf(']]') - 2;
    const { document, filePath } = open(file, marked.replace('[[', '').replace(']]', ''));
    return { document, filePath, range: { start: document.positionAt(from), end: document.positionAt(to) } };
  }

  /**
   * Extracts a selection into the first folder on offer.
   *
   * @param {string} file - Path below the site.
   * @param {string} marked - Source with the selection marked.
   * @param {Partial<ExtractIncludeSettings>} changes - Settings that differ from the
   *   defaults.
   * @param {string} name - Name typed by the user.
   * @returns {{ error: string; page: string; file: string; content: string; }} The new
   *   file and its text, and the page afterwards.  Or the error, with the
   * others empty.
   * @throws {AssertionError} If the edit does not start by creating the file.
   */
  function extract(file: string, marked: string, changes: Partial<ExtractIncludeSettings> = {}, name = 'Card') {
    const { document, filePath, range } = select(file, marked);
    const config = settings(changes);
    const directory = getExtractOptions(filePath, project, config).directories[0].path;
    const result = runExtractInclude(document, filePath, { range, name, directory }, project, config);
    if ('error' in result) {
      return { error: result.error, page: '', file: '', content: '' };
    }
    const [create, fill, replace] = result.edit.documentChanges as [CreateFile, TextDocumentEdit, TextDocumentEdit];
    assert.strictEqual(create.kind, 'create');
    return {
      error: '',
      file: relative(URI.parse(create.uri).fsPath),
      content: TextDocument.applyEdits(TextDocument.create('a:', '', 0, ''), fill.edits as never),
      page: TextDocument.applyEdits(document, replace.edits as never),
    };
  }

  /**
   * Whether the lightbulb offers to extract a selection.
   *
   * @param {string} marked - Source with the selection marked.
   * @param {Partial<ExtractIncludeSettings>} changes - Settings that differ from the
   *   defaults.
   * @returns {boolean} True if it does.
   */
  const isOffered = (marked: string, changes: Partial<ExtractIncludeSettings> = {}): boolean => {
    const { document, range } = select(PAGE, marked);
    return buildCodeActions(
      { textDocument: document, range, context: { diagnostics: [] } },
      document,
      { project, extractInclude: settings(changes) }
    ).some((a) => /Extract/.test(a.title));
  };

  describe('what can be extracted', () => {
    it('is offered for whole tags and blocks', () => {
      assert.ok(isOffered('<div>[[<p>$Title</p>]]</div>'));
      assert.ok(isOffered('[[\n  <% if $A %>a<% else %>b<% end_if %>\n]]'));
      assert.ok(!isOffered('[[<p>$Title</p>]]', { enabled: false }));
    });

    it('is not offered when it would cut something in half', () => {
      for (const marked of [
        '[[<% if $A %>a]]<% end_if %>',
        '<% if $A %>[[a<% else %>b$C]]<% end_if %>',
        '<% if $A %>a[[$B<% end_if %>]]',
        '<% i[[f $A %>a<% end_if %>]]',
        '[[<p>$Tit]]le</p>',
        '[[<p>{$Title]]}</p>',
        '<p cla[[ss="$A">b</p>]]',
        '[[   ]]',
        'just [[some]] words',
      ]) {
        assert.ok(!isOffered(marked), marked);
      }
    });
  });

  describe('extracting', () => {
    it('moves the markup, and keeps its shape', () => {
      const result = extract(PAGE, '<main>\n  [[<div>\n    $Title\n  </div>]]\n</main>\n');
      assert.deepStrictEqual(result, {
        error: '',
        file: 'app/templates/Includes/Card.ss',
        content: '<div>\n  $Title\n</div>\n',
        page: '<main>\n  <% include Card %>\n</main>\n',
      });
    });

    it('uses the namespace of the template', () => {
      const result = extract(PERSON, '[[<p>$Name</p>]]');
      assert.strictEqual(result.file, 'app/templates/App/Model/Includes/Card.ss');
      assert.strictEqual(result.page, '<% include App/Model/Card %>');
    });

    it('passes what an include cannot reach', () => {
      const { page, content } = extract(
        PAGE,
        '<% loop $Related %>[[<p>$Title $Up.Title {$Up.Title} $Top.Author.Name $Pos</p>]]<% end_loop %>'
      );
      assert.strictEqual(
        page,
        '<% loop $Related %><% include Card UpTitle=$Up.Title, TopAuthorName=$Top.Author.Name %><% end_loop %>'
      );
      assert.strictEqual(content, '<p>$Title $UpTitle {$UpTitle} $TopAuthorName $Pos</p>\n');
    });

    it('reaches those from the top inside a nested block', () => {
      const { page, content } = extract(
        PAGE,
        '<% loop $Related %>[[<% with $Author %>$Name $Up.Title $Up.Up.Title<% end_with %>]]<% end_loop %>'
      );
      assert.strictEqual(page, '<% loop $Related %><% include Card UpUpTitle=$Up.Up.Title %><% end_loop %>');
      assert.strictEqual(content, '<% with $Author %>$Name $Up.Title $Top.UpUpTitle<% end_with %>\n');
    });

    it('passes on arguments given to the template itself', () => {
      const { page, content } = extract('app/templates/Includes/PersonBox.ss', '<h2>[[<b>$Heading</b>$Name]]</h2>');
      assert.strictEqual(page, '<h2><% include Card Heading=$Heading %></h2>');
      assert.strictEqual(content, '<b>$Heading</b>$Name\n');
      assert.match(extract(PAGE, '<%-- @var $Extra --%>\n[[<b>$Extra</b>]]').page, /include Card Extra=\$Extra %>/);
    });

    it('refuses $Up on its own', () => {
      assert.match(extract(PAGE, '<% loop $Related %>[[<b>$Up</b>]]<% end_loop %>').error, /on their own/);
    });
  });

  describe('settings', () => {
    const SOURCE = '[[<p>$Title $Author.Name $Resized(1) $SiteConfig.Title</p>]]';

    it('directories, with placeholders and relative paths', () => {
      /**
       * Where an include goes with this folder configured.
       *
       * @param {string} directory - The `directories` setting.
       * @param {string} file - The template it is extracted from.
       * @returns {string} The created file and the include tag, or the error.
       */
      const at = (directory: string, file = PERSON) => {
        const { file: created, page, error } = extract(file, '[[<p>$Name</p>]]', { directories: [directory] });
        return error || `${created} ${page}`;
      };
      assert.strictEqual(at('themes/simple/templates/Includes'), 'themes/simple/templates/Includes/Card.ss <% include Card %>');
      assert.strictEqual(at('${templateRoot}/Components'), 'app/templates/Components/Card.ss <% include Components/Card %>');
      assert.strictEqual(at('${currentDir}'), 'app/templates/App/Model/Card.ss <% include App/Model/Card %>');
      assert.strictEqual(at('${workspaceFolder}/app/templates/UI/Includes'), 'app/templates/UI/Includes/Card.ss <% include UI/Card %>');
      assert.match(at('app/partials'), /only finds includes below a "templates" folder/);
      assert.match(at('app/templates/Includes/Cards'), /because of the "Includes" folder/);
    });

    it('askForDirectory', () => {
      const { filePath } = open(PAGE, '');
      const two = ['${templateRoot}/Includes', 'themes/simple/templates/Includes'];
      /**
       * What the user is asked about folders.
       *
       * @param {Partial<ExtractIncludeSettings>} changes - Settings that differ from the
       *   defaults.
       * @returns {(string | boolean)[]} Whether to ask, then the folders on offer.
       */
      const options = (changes: Partial<ExtractIncludeSettings>) => {
        const { ask, directories } = getExtractOptions(filePath, project, settings(changes));
        return [ask, ...directories.map((d) => d.label)];
      };
      assert.deepStrictEqual(options({}), [false, 'app/templates/Includes']);
      assert.deepStrictEqual(options({ directories: two }), [true, 'app/templates/Includes', 'themes/simple/templates/Includes']);
      assert.deepStrictEqual(options({ directories: two, askForDirectory: 'never' }), [false, 'app/templates/Includes']);
      assert.deepStrictEqual(options({ askForDirectory: 'always' }), [true, 'app/templates/Includes', 'themes/simple/templates/Includes']);
    });

    it('naming and namePattern', () => {
      /**
       * The file created for a name.
       *
       * @param {string} name - Name typed by the user.
       * @param {Partial<ExtractIncludeSettings>} changes - Settings that differ from the
       *   defaults.
       * @returns {string} Its file name, or the error.
       */
      const named = (name: string, changes: Partial<ExtractIncludeSettings>) => {
        const { file, error } = extract(PAGE, SOURCE, changes, name);
        return error || path.basename(file);
      };
      assert.strictEqual(named('my_Card', {}), 'my_Card.ss');
      assert.match(named('my card', {}), /can't be the name/);
      assert.match(named('my-card', {}), /can't be the name/);
      assert.strictEqual(named('my card', { naming: 'PascalCase' }), 'MyCard.ss');
      assert.strictEqual(named('MyCard', { naming: 'camelCase' }), 'myCard.ss');
      assert.strictEqual(named('MyCard', { naming: 'snake_case' }), 'my_card.ss');
      assert.strictEqual(named('Card', { namePattern: '${name}Partial' }), 'CardPartial.ss');
      assert.match(named('PersonBox', {}), /already exists/);
    });

    it('nameSeparator', () => {
      assert.strictEqual(extract(PERSON, '[[<p></p>]]', { nameSeparator: '\\' }).page, '<% include App\\Model\\Card %>');
    });

    it('passArguments', () => {
      assert.strictEqual(extract(PAGE, SOURCE).page, '<% include Card %>');
      assert.strictEqual(extract(PAGE, SOURCE, { passArguments: 'all' }).page, '<% include Card Title=$Title, Author=$Author %>');
    });

    it('documentArguments and header', () => {
      const { content } = extract(PAGE, '[[<p>$Title $Author.Name</p>]]', {
        passArguments: 'all',
        documentArguments: true,
        header: '<%-- Ours --%>\n',
      });
      assert.strictEqual(
        content,
        '<%-- Ours --%>\n<%--\n  @var DBVarchar $Title\n  @var App\\Model\\Person $Author\n--%>\n<p>$Title $Author.Name</p>\n'
      );
    });
  });

  describe('creating a missing include', () => {
    /**
     * The fixes for a missing include.
     *
     * @param {string} source - Source with the include tag.
     * @param {Partial<ExtractIncludeSettings>} changes - Settings that differ from the
     *   defaults.
     * @returns {CodeAction[]} Those that create a file.
     */
    const create = (source: string, changes: Partial<ExtractIncludeSettings> = {}) => {
      const { document } = open(PAGE, source);
      const diagnostics = runDiagnostics(document, project).filter((d) => d.code === 'SS_W002');
      return buildCodeActions(
        { textDocument: document, range: diagnostics[0].range, context: { diagnostics } },
        document,
        { project, extractInclude: settings(changes) }
      ).filter((a) => /^Create/.test(a.title));
    };

    it('puts it where SilverStripe will find it', () => {
      /**
       * The titles of those fixes.
       *
       * @param {string} source - Source with the include tag.
       * @param {string[]} directories - The `directories` setting, if not the default.
       * @returns {string[]} One for each fix.
       */
      const titles = (source: string, directories?: string[]) =>
        create(source, directories && { directories }).map((a) => a.title);
      assert.deepStrictEqual(titles('<% include New %>'), ['Create app/templates/Includes/New.ss']);
      assert.deepStrictEqual(titles('<% include App\\Card %>'), ['Create app/templates/App/Includes/Card.ss']);
      assert.deepStrictEqual(titles('<% include App/Card %>', ['${templateRoot}/Any', 'themes/simple/templates/Includes']), [
        'Create app/templates/App/Card.ss',
        'Create themes/simple/templates/App/Includes/Card.ss',
      ]);
      assert.deepStrictEqual(titles('<% include New %>', ['app/partials']), []);
    });

    it('can list the arguments it is given', () => {
      const [action] = create('<% include New Title=$Title, Big=true %>', { documentArguments: true });
      const [, fill] = action.edit!.documentChanges as [CreateFile, TextDocumentEdit];
      assert.strictEqual((fill.edits[0] as { newText: string }).newText, '<%--\n  @var $Title\n  @var $Big\n--%>\n');
    });
  });
});
