/**
 * templateNames.test.ts — SS_W006 (unused include arguments) and SS_W007
 * (templates PHP renders that don't exist).
 */

import * as assert from 'assert';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { buildCodeActions } from '../../../src/server/features/diagnostics/codeActions';
import { detectMissingTemplates } from '../../../src/server/features/diagnostics/rules/missingTemplateRule';
import { detectUnusedArguments } from '../../../src/server/features/diagnostics/rules/unusedArgumentRule';
import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import { Project } from '../../../src/server/features/indexer/project';
import { TemplateIndex } from '../../../src/server/features/indexer/templateIndex';
import { DEFAULTS } from '../../../src/server/settings';

/**
 * An index of templates that are not on disk.
 *
 * @param {Record<string, string>} files - Text by path, without `.ss`.
 * @returns {TemplateIndex} The index.
 */
function index(files: Record<string, string>): TemplateIndex {
  const templates = new TemplateIndex();
  for (const [file, text] of Object.entries(files)) {
    templates.set(`/site/${file}.ss`, text);
  }
  return templates;
}

describe('SS_W006 unused include arguments', () => {
  /**
   * The arguments reported for a template that includes `Card`.
   *
   * @param {string} source - The template with the include tag.
   * @param {string} card - Text of `Card`.
   * @param {Record<string, string>} more - Other templates, as for {@link index}.
   * @returns {string[]} Each name, with `-> suggestion` if there is one.
   */
  const unused = (source: string, card: string, more: Record<string, string> = {}) =>
    detectUnusedArguments(source, index({ 'app/templates/Includes/Card': card, ...more })).map((i) =>
      i.suggestion ? `${i.name} -> ${i.suggestion}` : i.name
    );

  it('reports an argument the include never reads, with the closest name', () => {
    assert.deepStrictEqual(unused('<% include Card Titel=$Title %>', '<h2>$Title</h2>'), ['Titel -> Title']);
    assert.deepStrictEqual(unused('<% include Card title=$Title %>', '<h2>$Title</h2>'), ['title -> Title']);
    assert.deepStrictEqual(unused('<% include Card Title=$Title, Colour="red" %>', '$Title'), ['Colour']);
    // The word alone, or in a comment, is not a use.
    assert.deepStrictEqual(unused('<% include Card Size=1 %>', '<p>Size</p><%-- $Size --%>'), ['Size']);
  });

  it('does not suggest a name that is already passed', () => {
    assert.deepStrictEqual(unused('<% include Card Title=$Title, Titel=$X %>', '$Title'), ['Titel']);
  });

  it('counts every way of reading it', () => {
    for (const card of [
      '$Title',
      '{$Title}',
      '$Title.RAW',
      '$Top.Title',
      '<% loop $Items %>$Up.Title<% end_loop %>',
      '<% if Title %>x<% end_if %>',
      '<% if $A && not Title %>x<% end_if %>',
      '<% if $A == $Title %>x<% end_if %>',
      '<% with Title %>x<% end_with %>',
      '<% cached \'x\', Title %>x<% end_cached %>',
      '$Link($Title)',
      '<a href="$Title">x</a>',
      '<script>const a = "$Title.JS";</script>',
      '<%t A.B name=$Title %>',
      '<% include Inner Heading=$Title %>',
      '<%-- @var string $Title --%>',
    ]) {
      assert.deepStrictEqual(unused('<% include Card Title=$X %>', card), [], card);
    }
  });

  it('knows arguments do not reach nested includes', () => {
    const inner = { 'app/templates/Includes/Inner': '$Title' };
    assert.deepStrictEqual(unused('<% include Card Title=$X %>', '<% include Inner %>', inner), ['Title']);
    assert.deepStrictEqual(unused('<% include Card Title=$X %>', '<% include Inner Title=$Y %>', inner), ['Title']);
  });

  it('stays quiet when the include is missing, or another theme uses the argument', () => {
    assert.deepStrictEqual(unused('<% include Gone Title=$X %>', ''), []);
    const other = { 'themes/b/templates/Includes/Card': '$Title' };
    assert.deepStrictEqual(unused('<% include Card Title=$X %>', '<p></p>', other), []);
  });

  it('is not confused by values', () => {
    assert.deepStrictEqual(unused('<% include Card Url="/?a=1, b=2", Title=$Fill(1, 2) %>', '$Url $Title'), []);
    assert.deepStrictEqual(unused('<%-- <% include Card Nope=1 %> --%>', '$Title'), []);
  });

  it('can rename or remove the argument', () => {
    const project = new Project();
    project.templates = index({ 'app/templates/Includes/Card': '$Title $Link' });
    /**
     * Applies a fix for the only problem in a template.
     *
     * @param {string} source - Template source.
     * @param {RegExp} title - Matches the title of the fix.
     * @returns {string} The source afterwards.
     * @throws {AssertionError} If there are other problems.
     */
    const fix = (source: string, title: RegExp): string => {
      const document = TextDocument.create('file:///site/a.ss', 'silverstripe', 1, source);
      const diagnostics = runDiagnostics(document, project);
      assert.deepStrictEqual(diagnostics.map((d) => d.code), ['SS_W006']);
      const actions = buildCodeActions(
        { textDocument: document, range: diagnostics[0].range, context: { diagnostics } },
        document,
        { project, extractInclude: DEFAULTS.extractInclude }
      );
      const action = actions.find((a) => title.test(a.title));
      return TextDocument.applyEdits(document, action!.edit!.changes![document.uri]);
    };
    assert.strictEqual(fix('<% include Card Titel=$A %>', /Change to "Title"/), '<% include Card Title=$A %>');
    assert.strictEqual(fix('<% include Card Foo=$A(1, 2) %>', /Remove/), '<% include Card  %>');
    assert.strictEqual(fix('<% include Card Foo=$A, Link=$B %>', /Remove/), '<% include Card Link=$B %>');
    assert.strictEqual(fix('<% include Card Link=$B, Foo=$A %>', /Remove/), '<% include Card Link=$B %>');
  });
});

describe('SS_W007 missing templates in PHP', () => {
  const templates = index({
    'app/templates/Page': '',
    'app/templates/Layout/HomePage': '',
    'app/templates/App/Card': '',
    'app/templates/Includes/Box': '',
    'app/templates/Emails/Welcome': '',
  });
  /**
   * The messages for one statement in a PHP method.
   *
   * @param {string} code - The statement, without its semicolon.
   * @returns {string[]} One for each issue.
   */
  const missing = (code: string) =>
    detectMissingTemplates(`<?php\nclass A {\n  function b() {\n    ${code};\n  }\n}\n`, templates).map((i) => i.message);

  it('reports a name with no template', () => {
    assert.deepStrictEqual(missing("$this->renderWith('App/Crad')"), [
      'Template "App/Crad" could not be found. Did you mean "App/Card"?',
    ]);
    assert.deepStrictEqual(missing("$email->setHTMLTemplate('Emails/Nothing')"), [
      'Template "Emails/Nothing" could not be found.',
    ]);
    assert.strictEqual(missing("new SSViewer('Nope')").length, 1);
    assert.strictEqual(missing("SSViewer::create('Nope')").length, 1);
    assert.deepStrictEqual(missing("$x->renderWith(['No', 'Neither'])"), ['None of these templates exist.']);
  });

  it('explains includes and layouts, which need more than their name', () => {
    assert.match(missing("$x->renderWith('Box')")[0], /Did you mean "Includes\/Box"\?/);
    assert.match(missing("$x->renderWith('Welcome')")[0], /Did you mean "Emails\/Welcome"\?/);
    assert.match(missing("$x->renderWith('HomePage')")[0], /only exists as a layout.*\['HomePage', 'Page'\]/);
  });

  it('accepts what SilverStripe accepts', () => {
    for (const code of [
      "$x->renderWith('App/Card')",
      "$x->renderWith('App\\\\Card')",
      '$x->renderWith("App/Card", ["Title" => "Nope"])',
      "$x->renderWith('Includes/Box')",
      "$x->renderWith(['HomePage', 'Page'])",
      "$x->renderWith(['HomePage_custom', 'Page'])",
      "$x->renderWith(array('Nope', 'Page',))",
    ]) {
      assert.deepStrictEqual(missing(code), [], code);
    }
  });

  it('leaves names that depend on something else alone', () => {
    for (const code of [
      "$x->renderWith('Render/' . $name)",
      '$x->renderWith("Render/$name")',
      '$x->renderWith($name)',
      "$x->renderWith($a ? 'A' : 'B')",
      "$x->renderWith(['Nope', $name])",
      "$x->renderWith(['Nope', static::class])",
      "$x->renderWith(['type' => 'Includes', 'Nope'])",
      "$x->renderWith([...$names, 'Nope'])",
      "$x->renderWith($this->pick('Nope'))",
      "$x->renderWith('')",
      "$x->renderWith('/tmp/file.ss')",
      "$x->renderWith('SilverStripe/Forms/Gone')",
      "$mailer->setTemplate('Nope')",
      "// $x->renderWith('Nope')",
      "$s = \"->renderWith('Nope')\"",
    ]) {
      assert.deepStrictEqual(missing(code), [], code);
    }
  });

  it('only runs on PHP, and needs templates to compare with', () => {
    const project = new Project();
    const source = "<?php\n$x->renderWith('Nope');\n<% if $A %>";
    /**
     * Diagnostics for the same text in either language.
     *
     * @param {string} language - `php` or `silverstripe`.
     * @returns {(string | number | undefined)[]} Their codes.
     */
    const codes = (language: string) =>
      runDiagnostics(TextDocument.create('file:///site/a.php', language, 1, source), project).map((d) => d.code);
    assert.deepStrictEqual(codes('php'), []);
    project.templates = templates;
    assert.deepStrictEqual(codes('php'), ['SS_W007']);
    assert.deepStrictEqual(codes('silverstripe'), ['SS_E001']);
    const ignored = "<?php\n// <%-- silverstripe-ignore next-line --%>\n$x->renderWith('Nope');";
    assert.deepStrictEqual(runDiagnostics(TextDocument.create('file:///b.php', 'php', 1, ignored), project), []);
  });
});
