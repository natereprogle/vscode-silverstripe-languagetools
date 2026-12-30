/**
 * projectTools.test.ts
 *
 * The features that need VS Code itself: links above PHP, extracting an
 * include from start to finish, and the Template Map.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { buildMap, type MapItem } from '../../../src/client/templateMap';

const { Workspace } = vscode.ConfigurationTarget;

describe('project tools', function () {
  this.timeout(40_000);

  const root = (): string => vscode.workspace.workspaceFolders![0].uri.fsPath;
  const fileUri = (file: string): vscode.Uri => vscode.Uri.file(path.join(root(), file));
  const setting = (name: string, value: unknown): Thenable<void> =>
    vscode.workspace.getConfiguration('silverstripe').update(name, value, Workspace);
  const show = async (file: string): Promise<vscode.TextEditor> =>
    vscode.window.showTextDocument(await vscode.workspace.openTextDocument(fileUri(file)));
  async function until<T>(what: string, read: () => Thenable<T | undefined> | T | undefined): Promise<T> {
    for (let i = 0; i < 100; i += 1) {
      const value = await read();
      if (value) {
        return value;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`timed out waiting for ${what}`);
  }

  before(async () => {
    await vscode.extensions.getExtension('natereprogle.silverstripe-language-tools')!.activate();
    await setting('index.enabled', true);
  });
  after(async () => {
    await setting('index.enabled', undefined);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('links PHP to the templates that use it, and follows unsaved edits', async () => {
    const editor = await show('app/src/Model/Person.php');
    const lenses = (): Thenable<vscode.CodeLens[]> =>
      vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', editor.document.uri);
    const find = async (line: number): Promise<vscode.CodeLens | undefined> =>
      (await lenses()).find((l) => /^Renders 2 templates/.test(l.command?.title ?? '') && l.range.start.line === line);

    const lens = await until('the link above the class', () => find(10));
    await vscode.commands.executeCommand(lens.command!.command, ...lens.command!.arguments!);

    await editor.edit((edit) => edit.insert(new vscode.Position(1, 0), '\n\n'));
    await until('the link to move', () => find(12));
    await vscode.commands.executeCommand('workbench.action.files.revert');
  });

  it('does not close generics in PHP as if they were tags', async () => {
    const editor = await show('app/src/Model/Person.php');
    const { document } = editor;
    // Once links appear, the server is following this file.
    await until('the links', async () =>
      (await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', document.uri))[0]
    );
    try {
      await editor.edit((edit) => edit.insert(new vscode.Position(1, 0), '// $a->b\n\n'));
      editor.selection = new vscode.Selection(2, 0, 2, 0);
      await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
      for (const text of '// DataList<SomeObject>') {
        await vscode.commands.executeCommand('type', { text });
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.strictEqual(document.lineAt(2).text, '// DataList<SomeObject>');
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  it('goes from a template to its PHP and back, to where the user was', async () => {
    const template = await show('app/templates/App/ProfileCard.ss');
    const go = async (file: string): Promise<vscode.TextEditor> => {
      await vscode.commands.executeCommand('silverstripe.goToRelated');
      return until(file, () => {
        const editor = vscode.window.activeTextEditor;
        return editor?.document.uri.fsPath === fileUri(file).fsPath ? editor : undefined;
      });
    };
    template.selection = new vscode.Selection(0, 3, 0, 3);
    const php = await go('app/src/Model/Person.php');
    assert.match(php.document.lineAt(php.selection.active.line).text, /renderWith\('App\/ProfileCard'\)/);
    // The cursor is on the name, so there is only one way back.
    const back = await go('app/templates/App/ProfileCard.ss');
    assert.strictEqual(back.selection.active.character, 3);
  });

  it('offers template names in PHP, warns, and follows them', async () => {
    const editor = await show('app/src/Model/Person.php');
    const { document } = editor;
    try {
      const at = document.positionAt(document.getText().indexOf('ProfileCard'));
      const links = await until('the definition', async () => {
        const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
          'vscode.executeDefinitionProvider',
          document.uri,
          at
        );
        return found.length > 0 ? found : undefined;
      });
      const [target] = links.map((l) => ('uri' in l ? l.uri : l.targetUri));
      assert.strictEqual(target.fsPath, fileUri('app/templates/App/ProfileCard.ss').fsPath);

      const list = await vscode.commands.executeCommand<vscode.CompletionList>(
        'vscode.executeCompletionItemProvider',
        document.uri,
        at
      );
      assert.ok(list.items.some((i) => i.label === 'App/ProfileCard'));

      await editor.edit((edit) => edit.insert(at, 'X'));
      await until('the warning', () =>
        vscode.languages.getDiagnostics(document.uri).find((d) => d.code === 'SS_W007')
      );
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  it('surrounds a selection, ready to type the condition', async () => {
    const editor = await show('app/templates/Layout/Page.ss');
    const { document } = editor;
    try {
      const range = document.lineAt(0).range;
      const action = await until('the refactoring', async () =>
        (
          await vscode.commands.executeCommand<vscode.CodeAction[]>(
            'vscode.executeCodeActionProvider',
            document.uri,
            range,
            'refactor.surround'
          )
        ).find((a) => a.title === 'Surround with <% if %>')
      );
      await vscode.commands.executeCommand(action.command!.command, ...action.command!.arguments!);
      const { insertSpaces, indentSize } = editor.options;
      const indent = insertSpaces ? ' '.repeat(Number(indentSize)) : '\t';
      assert.strictEqual(document.getText().trim(), `<% if $Condition %>\n${indent}<h1>$Title</h1>\n<% end_if %>`);
      assert.strictEqual(document.getText(editor.selection), '$Condition');
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  it('extracts an include, saves it, and opens it', async () => {
    const { showInputBox } = vscode.window;
    vscode.window.showInputBox = (() => Promise.resolve('page title')) as typeof showInputBox;
    try {
      await setting('extractInclude.naming', 'PascalCase');
      await setting('extractInclude.openAfter', 'active');
      const editor = await show('app/templates/Layout/Page.ss');
      const { document } = editor;
      const end = document.positionAt(document.getText().trimEnd().length);
      const range = new vscode.Range(new vscode.Position(0, 0), end);
      const actions = await until('the refactoring', async () => {
        const all = await vscode.commands.executeCommand<vscode.CodeAction[]>(
          'vscode.executeCodeActionProvider',
          document.uri,
          range
        );
        return all.find((a) => /Extract to include/.test(a.title));
      });
      await vscode.commands.executeCommand(actions.command!.command, ...actions.command!.arguments!);

      assert.strictEqual(document.getText().trim(), '<% include PageTitle %>');
      const created = path.join(root(), 'app/templates/Includes/PageTitle.ss');
      assert.strictEqual(fs.readFileSync(created, 'utf8'), '<h1>$Title</h1>\n');
      assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, vscode.Uri.file(created).fsPath);
      fs.rmSync(created);
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('workbench.action.files.revert');
    } finally {
      vscode.window.showInputBox = showInputBox;
      await setting('extractInclude.naming', undefined);
      await setting('extractInclude.openAfter', undefined);
    }
  });

  it('arranges the template map', () => {
    const node = (name: string, more: object = {}) => ({
      uri: `file:///${name}`,
      name,
      type: 'main' as const,
      renderedBy: [],
      includes: [],
      isUnused: false,
      ...more,
    });
    const include = (name: string) => ({ name, uris: [`file:///${name}`] });
    const outline = (items: MapItem[], depth = 0): string[] =>
      items.flatMap((i) => [
        `${'  '.repeat(depth)}${i.label}${i.description ? ` (${i.description})` : ''}`,
        ...outline(i.children(), depth + 1),
      ]);
    assert.deepStrictEqual(
      outline(
        buildMap([
          node('Page', { renderedBy: ['Page', 'App\\PageController'], includes: [include('Box'), { name: 'Gone', uris: [] }] }),
          node('Box', { type: 'Includes', includes: [include('Box'), include('FromModule')] }),
          node('Old', { isUnused: true }),
        ])
      ),
      [
        'Classes (1)',
        '  Page, PageController',
        '    Page',
        '      Box (Includes)',
        '        Box (includes itself)',
        '        FromModule (from a module)',
        '      Gone (not found)',
        'Includes (1)',
        '  Box (Includes)',
        '    Box (includes itself)',
        '    FromModule (from a module)',
        'Possibly unused (1)',
        '  Old',
      ]
    );
  });

  it('shows the template map view', async () => {
    await vscode.commands.executeCommand('silverstripe.templateMap.focus');
    await vscode.commands.executeCommand('silverstripe.refreshTemplateMap');
  });
});
