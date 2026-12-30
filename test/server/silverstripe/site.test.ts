/**
 * site.test.ts
 *
 * Completion, hover, definition and signature help against the small site in
 * `test/fixtures/site`.  `|` marks the cursor in each template.
 */

import * as assert from 'assert';
import * as path from 'path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import { Project } from '../../../src/server/features/indexer/project';
import { provideSilverStripeCompletions } from '../../../src/server/features/silverstripe/completion';
import { findDefinitions } from '../../../src/server/features/silverstripe/definition';
import { provideSilverStripeHover } from '../../../src/server/features/silverstripe/hover';
import { provideSignatureHelp } from '../../../src/server/features/silverstripe/signatureHelp';

const SITE = path.join(__dirname, '..', '..', '..', '..', 'test', 'fixtures', 'site');
const PAGE = 'app/templates/Page.ss';
const PERSON = 'app/templates/App/Model/Person.ss';
const project = new Project();

/**
 * Opens a template with a cursor.
 *
 * @param {string} file - Path below the site.
 * @param {string} marked - Source with `|` at the cursor.
 * @returns {{ source: string; offset: number; filePath: string; document: TextDocument; position: Position; }}
 *   The document, its text and path, and the cursor as an offset and a position.
 */
function cursor(file: string, marked: string) {
  const offset = marked.indexOf('|');
  const source = marked.replace('|', '');
  const filePath = path.join(SITE, file);
  const document = TextDocument.create(URI.file(filePath).toString(), 'silverstripe', 1, source);
  return { source, offset, filePath, document, position: document.positionAt(offset) };
}

/**
 * What is offered at the cursor.
 *
 * @param {string} file - Path below the site.
 * @param {string} marked - Source with `|` at the cursor.
 * @returns {string[] | null} The labels, or null when HTML, CSS or JavaScript should
 *   answer.
 */
function completions(file: string, marked: string): string[] | null {
  const { document, position, filePath } = cursor(file, marked);
  const list = provideSilverStripeCompletions(document, position, filePath, project);
  return list && list.items.map((i) => i.label);
}

/**
 * Where Go to Definition leads.
 *
 * @param {string} file - Path below the site.
 * @param {string} marked - Source with `|` at the cursor.
 * @returns {string[]} `path:line` for each location.
 */
function definitions(file: string, marked: string): string[] {
  const { source, offset, filePath } = cursor(file, marked);
  return findDefinitions(source, offset, filePath, project).map(
    (l) => `${path.relative(SITE, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`
  );
}

/**
 * The hover text at the cursor.
 *
 * @param {string} file - Path below the site.
 * @param {string} marked - Source with `|` at the cursor.
 * @returns {string} Its Markdown, or an empty string.
 */
function hover(file: string, marked: string): string {
  const { document, position, filePath } = cursor(file, marked);
  const contents = provideSilverStripeHover(document, position, filePath, project)?.contents;
  return (contents as { value: string } | undefined)?.value ?? '';
}

/**
 * Checks that names are on offer.  There may be others.
 *
 * @param {string[] | null} actual - What is offered.
 * @param {string[]} expected - Names that must be there.
 * @returns {void} Nothing.
 * @throws {AssertionError} If one is missing.
 */
function includesAll(actual: string[] | null, ...expected: string[]): void {
  for (const name of expected) {
    assert.ok(actual?.includes(name), `expected ${name} in ${JSON.stringify(actual)}`);
  }
}

describe('SilverStripe features on a real site layout', () => {
  before(() =>
    project.configure([SITE], { enabled: true, includeVendor: false, exclude: [], includeFolders: [], locale: 'en' })
  );

  describe('linking templates to classes', () => {
    it('uses the page and its controller for a page template', () => {
      includesAll(completions(PAGE, '$|'), 'Title', 'Author', 'Related', 'Summary');
    });

    it('loads inherited framework members without indexing vendor', () => {
      includesAll(completions(PAGE, '$|'), 'ID', 'Created');
    });

    it('uses the class that renders the template by name', () => {
      includesAll(completions('app/templates/App/ProfileCard.ss', '$|'), 'Name', 'Posts');
    });

    it('gives an include the scope and arguments of its callers', () => {
      includesAll(completions('app/templates/Includes/PersonBox.ss', '$|'), 'Name', 'Heading');
    });

    it('does not offer arguments of an outer include in a nested one', () => {
      const box = path.join(SITE, 'app/templates/Includes/PersonBox.ss');
      const { text } = project.templates.get(box)!;
      project.templates.set(box, `${text}<% include Nested %>`);
      try {
        const offered = completions('app/templates/Includes/Nested.ss', '$|');
        includesAll(offered, 'Name');
        assert.ok(!offered?.includes('Heading'));
      } finally {
        project.templates.set(box, text);
      }
    });

    it('merges traits, YAML extensions and annotations', () => {
      includesAll(completions(PERSON, '$|'), 'Greeting', 'Badge', 'Nickname', 'Friends');
    });

    it('honours a used-by directive', () => {
      const source = '<%-- used-by: app/src/Model/Post.php --%>\n$|';
      includesAll(completions('app/templates/Includes/Loose.ss', source), 'Writer');
    });
  });

  describe('annotations', () => {
    const LOOSE = 'app/templates/Includes/Loose.ss';
    // A comment that declares a plain value, a list, an object and a name without a type.
    const vars = [
      '<%--',
      '  @var string $Tagline  Shown under the title',
      '  @var DataList<App\\Model\\Person> $Staff',
      '  @var Post $Latest',
      '  @var $Anything',
      '--%>',
      '',
    ].join('\n');

    it('accepts @used-by in any comment, with or without a colon', () => {
      const file = 'app/src/Model/Post.php';
      for (const comment of [
        `<%-- @used-by ${file} --%>`,
        `<%-- @used-by: ${file} --%>`,
        `<p></p>\n<%--\n  * @used-by app/src/Nope.php, ${file}\n--%>`,
      ]) {
        includesAll(completions(LOOSE, `${comment}\n$|`), 'Writer');
      }
      assert.ok(!completions(LOOSE, `<p></p><%-- used-by: ${file} --%>$|`)?.includes('Writer'));
    });

    it('offers @var variables and follows their types', () => {
      includesAll(completions(LOOSE, `${vars}$|`), 'Tagline', 'Staff', 'Latest', 'Anything');
      includesAll(completions(LOOSE, `${vars}$Latest.Writer.|`), 'Nickname');
      includesAll(completions(LOOSE, `${vars}<% loop $Staff %>$|<% end_loop %>`), 'Nickname');
      includesAll(completions(LOOSE, `${vars}$Staff.First.|`), 'Nickname');
    });

    it('needs $Top or $Up inside a loop, as in SilverStripe', () => {
      /**
       * Puts text inside a loop over `$Staff`.
       *
       * @param {string} s - The text.
       * @returns {string} The template source.
       */
      const inLoop = (s: string): string => `${vars}<% loop $Staff %>${s}<% end_loop %>`;
      assert.ok(!completions(LOOSE, inLoop('$|'))?.includes('Tagline'));
      includesAll(completions(LOOSE, inLoop('$Top.|')), 'Tagline');
      includesAll(completions(LOOSE, inLoop('$Up.|')), 'Tagline');
    });

    it('adds to the class instead of replacing it', () => {
      includesAll(completions(PAGE, `${vars}$|`), 'Tagline', 'Author', 'Title');
      includesAll(completions(PAGE, '<%-- @var $Author Who wrote it --%>$Author.|'), 'Nickname');
    });

    it('describes them on hover and jumps to the comment', () => {
      const text = hover(LOOSE, `${vars}$Tag|line`);
      assert.match(text, /@var.*string/);
      assert.match(text, /Shown under the title/);
      assert.deepStrictEqual(definitions(LOOSE, `${vars}$Sta|ff`), [`${LOOSE}:3`]);
    });

    it('describes the arguments of an include to its callers', () => {
      const file = path.join(SITE, 'app/templates/Includes/Noted.ss');
      project.templates.set(file, '<%-- @var string $Size  Small or large --%>$Colour');
      try {
        const { document, position, filePath } = cursor(PAGE, '<% include Noted | %>');
        const { items } = provideSilverStripeCompletions(document, position, filePath, project)!;
        assert.deepStrictEqual(
          items.map((i) => [i.label, i.detail, i.documentation]),
          [
            ['Size', 'string', 'Small or large'],
            ['Colour', 'Used by Noted', undefined],
          ]
        );
      } finally {
        project.templates.delete(file);
      }
    });
  });

  describe('scope', () => {
    it('enters loops and with blocks', () => {
      const names = completions(PERSON, '<% loop $Posts %><% with $Writer %>$|<% end_with %><% end_loop %>');
      includesAll(names, 'Name');
      assert.ok(!names?.includes('Heading'));
    });

    it('leaves a block after its closer', () => {
      assert.ok(!completions(PERSON, '<% loop $Posts %><% end_loop %>$|')?.includes('Heading'));
    });

    it('follows $Up and $Top', () => {
      /**
       * Puts text two scopes deep: in a post, then in its writer.
       *
       * @param {string} s - The text.
       * @returns {string} The template source.
       */
      const wrap = (s: string): string => `<% loop $Posts %><% with $Writer %>${s}<% end_with %><% end_loop %>`;
      includesAll(completions(PERSON, wrap('$Up.|')), 'Heading');
      includesAll(completions(PERSON, wrap('$Top.|')), 'Name');
    });

    it('offers loop variables only inside loops', () => {
      includesAll(completions(PERSON, '<% loop $Posts %>$|<% end_loop %>'), 'IsLast');
      assert.ok(!completions(PERSON, '$|')?.includes('IsLast'));
    });
  });

  describe('completion', () => {
    it('follows chains through lists and arguments', () => {
      includesAll(completions(PERSON, '$Posts.|'), 'First', 'limit');
      includesAll(completions(PERSON, '$Posts.limit(3, 0).First.Writer.|'), 'Name');
      includesAll(completions(PAGE, '$Created.|'), 'Nice', 'Format');
    });

    it('hides members a template cannot use', () => {
      assert.ok(!completions(PAGE, '$|')?.includes('Secret'));
    });

    it('offers nothing after an unknown chain, and defers to HTML elsewhere', () => {
      assert.deepStrictEqual(completions(PAGE, '$Nope.|'), []);
      assert.strictEqual(completions(PAGE, '<di|'), null);
      assert.strictEqual(completions(PAGE, 'Hello $Title. |'), null);
      assert.strictEqual(completions(PAGE, '<script>$|</script>'), null);
    });

    it('offers template names, including those from modules', () => {
      includesAll(completions(PAGE, '<% include | %>'), 'PersonBox', 'Footer', 'ModuleNotice');
    });

    it('offers include arguments that are used but not passed yet', () => {
      assert.deepStrictEqual(completions(PAGE, '<% include PersonBox | %>'), ['Heading', 'Name', 'Posts']);
      assert.deepStrictEqual(
        completions(PAGE, '<% include PersonBox Heading=$Title, | %>'),
        ['Name', 'Posts']
      );
    });

    it('puts the closer for the current block first', () => {
      const { document, position, filePath } = cursor(PAGE, '<% if $A %><% loop $B %><% |');
      const list = provideSilverStripeCompletions(document, position, filePath, project);
      const first = list!.items.sort((a, b) => a.sortText!.localeCompare(b.sortText!))[0];
      assert.strictEqual(first.label, 'end_loop');
    });

    it('does not duplicate an existing %>', () => {
      const { document, position, filePath } = cursor(PAGE, '<% i| %>');
      const item = provideSilverStripeCompletions(document, position, filePath, project)!.items[0];
      assert.deepStrictEqual((item.textEdit as { range: { end: unknown } }).range.end, {
        line: 0,
        character: 7,
      });
    });
  });

  describe('definition', () => {
    it('finds fields, getters, relations and chained members', () => {
      assert.deepStrictEqual(definitions(PAGE, '$Ti|tle'), ['app/src/Page.php:9']);
      assert.deepStrictEqual(definitions(PAGE, '$Rela|ted'), ['app/src/PageController.php:6']);
      assert.deepStrictEqual(definitions(PAGE, '$Author.Na|me'), ['app/src/Model/Person.php:15']);
      assert.deepStrictEqual(definitions(PAGE, '<% loop Rela|ted %><% end_loop %>'), [
        'app/src/PageController.php:6',
      ]);
    });

    it('prefers the method over its casting entry', () => {
      assert.deepStrictEqual(definitions(PAGE, '$Li|nk'), ['app/src/Page.php:17']);
    });

    it('opens includes and layouts', () => {
      assert.deepStrictEqual(definitions(PAGE, '<% include Person|Box %>'), [
        'app/templates/Includes/PersonBox.ss:1',
      ]);
      assert.deepStrictEqual(definitions(PAGE, '$Lay|out'), ['app/templates/Layout/Page.ss:1']);
    });

    it('falls back to every match when the class is unknown', () => {
      assert.deepStrictEqual(definitions('app/templates/Includes/Loose.ss', '$Head|ing'), [
        'app/src/Model/Post.php:6',
      ]);
    });
  });

  it('describes a variable on hover', () => {
    const text = hover(PAGE, '$Author.Pos|ts');
    assert.match(text, /App\\Model\\Person::Posts/);
    assert.match(text, /list of App\\Model\\Post/);
    assert.match(hover(PAGE, '<% i|f $A %><% end_if %>'), /conditional/);
  });

  describe('signature help', () => {
    /**
     * Signature help at the cursor.
     *
     * @param {string} marked - Source with `|` at the cursor.
     * @returns {SignatureHelp | null} The help, or null.
     */
    const signature = (marked: string) => {
      const { source, offset, filePath } = cursor(PAGE, marked);
      return provideSignatureHelp(source, offset, filePath, project);
    };

    it('shows parameters and tracks the active one', () => {
      const help = signature('$Resized(|');
      assert.strictEqual(help?.signatures[0].label, 'Resized(int $width, $height = 100)');
      assert.strictEqual(help?.activeParameter, 0);
      assert.strictEqual(signature('$Resized(10, |)')?.activeParameter, 1);
    });

    it('is not confused by nested calls, strings or attributes', () => {
      assert.strictEqual(signature('<a title="$Resized($Created.Format(\'a,b\'), |)">')?.activeParameter, 1);
      assert.match(signature('$Resized($Created.Format("|"))')!.signatures[0].label, /^Format/);
      assert.strictEqual(signature('$Resized(1) (|'), null);
    });

    it('stays on a variadic parameter and includes docs', () => {
      const [format] = signature('$Created.Format("a", 1, 2, |)')!.signatures;
      // There are two parameters, and the second takes all remaining arguments.
      assert.strictEqual(format.activeParameter, 1);
      assert.strictEqual(format.parameters![0].documentation, 'CLDR pattern');
    });
  });

  it('resolves includes from modules and reports missing ones', () => {
    const { document } = cursor(PAGE, '<% include ModuleNotice %><% include Missing %>|');
    assert.deepStrictEqual(
      runDiagnostics(document, project).map((d) => d.message),
      ['Include template "Missing" could not be resolved to an existing .ss file.']
    );
  });
});
