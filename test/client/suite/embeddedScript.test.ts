/**
 * embeddedScript.test.ts
 *
 * VS Code's JavaScript support answering inside `<script>`.  `|` marks the
 * cursor.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DIR = path.join(__dirname, '..', '..', '..', 'tmp');

/**
 * Writes a template to disk and opens it in an editor.
 *
 * @param {string} name - File name.
 * @param {string} marked - Source with `|` at the cursor.
 * @returns {Promise<{ document: vscode.TextDocument; editor: vscode.TextEditor; position: vscode.Position; }>}
 *   The document, its editor, and the position of the cursor.
 */
async function open(name: string, marked: string) {
  const offset = marked.indexOf('|');
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, name);
  fs.writeFileSync(file, marked.replace('|', ''));
  const document = await vscode.workspace.openTextDocument(file);
  const editor = await vscode.window.showTextDocument(document);
  return { document, editor, position: document.positionAt(offset) };
}

/**
 * What VS Code offers to complete at a position.
 *
 * @param {vscode.Uri} uri - The document.
 * @param {vscode.Position} position - Where to complete.
 * @returns {Promise<string[]>} The labels, without the plain words VS Code suggests from
 *   the text.
 */
async function labels(uri: vscode.Uri, position: vscode.Position): Promise<string[]> {
  const list = await vscode.commands.executeCommand<vscode.CompletionList>(
    'vscode.executeCompletionItemProvider',
    uri,
    position
  );
  return list.items
    .filter((i) => i.kind !== vscode.CompletionItemKind.Text)
    .map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
}

/**
 * VS Code's JavaScript support takes a few seconds to start.
 *
 * @param {vscode.Uri} uri - The document.
 * @param {vscode.Position} position - Where to complete.
 * @param {string} label - The one to wait for.
 * @returns {Promise<string[]>} The labels once `label` is among them, or the last ones
 *   after about 15
 * seconds.
 */
async function waitForLabel(uri: vscode.Uri, position: vscode.Position, label: string): Promise<string[]> {
  for (let i = 0; i < 60; i += 1) {
    const found = await labels(uri, position);
    if (found.includes(label)) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return labels(uri, position);
}

describe('JavaScript inside <script>', function () {
  this.timeout(60_000);

  it("completes the script's own variables, around SilverStripe tags", async () => {
    const { document, editor, position } = await open(
      'script-own.ss',
      '<p>$Title</p>\n<script>\n<% if $A %>\nconst mine = { alpha: 1 };\n<% end_if %>\nmine.|;\n</script>\n'
    );
    const found = await waitForLabel(document.uri, position, 'alpha');
    assert.ok(found.includes('alpha'), JSON.stringify(found.slice(0, 20)));

    await editor.edit((edit) => edit.insert(document.positionAt(document.getText().indexOf(' }')), ', omega: 2'));
    const after = await waitForLabel(document.uri, position, 'omega');
    assert.ok(after.includes('omega'), 'follows edits');
  });

  it('knows browser APIs, and shows hover and parameters', async () => {
    const { document, position } = await open('script-dom.ss', '<script>\ndocument.querySelector(|)\n</script>\n');
    // Inside `querySelector`, three characters before the cursor.
    const name = position.translate(0, -3);
    assert.ok((await waitForLabel(document.uri, name, 'querySelector')).includes('querySelector'));

    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider', document.uri, name
    );
    const text = hovers.flatMap((h) => h.contents).map((c) => (typeof c === 'string' ? c : c.value)).join('\n');
    assert.match(text, /querySelector/);

    const help = await vscode.commands.executeCommand<vscode.SignatureHelp>(
      'vscode.executeSignatureHelpProvider', document.uri, position, '('
    );
    assert.match(help.signatures[0].label, /selectors/);
  });

  it('reports no problems for the blanked-out script', async () => {
    const { document, position } = await open('script-clean.ss', '<script>\nvar a = <% if $B %>1<% end_if %>;\na.|\n</script>\n');
    await labels(document.uri, position);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    // The script is a document of its own, whose problems would show in the Problems
    // view.
    const others = vscode.languages.getDiagnostics().filter(([uri, d]) => uri.scheme === 'silverstripe-script' && d.length > 0);
    assert.deepStrictEqual(others, []);
  });

  it('leaves CSS and SilverStripe to the server', async () => {
    const css = await open('style.ss', '<style>\n.a { col| }\n</style>\n');
    assert.ok((await labels(css.document.uri, css.position)).includes('color'));
    const tag = await open('script-tag.ss', '<script>\n<% |\n</script>\n');
    assert.ok((await labels(tag.document.uri, tag.position)).includes('end_if'));
  });
});
