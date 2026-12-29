/**
 * typing.test.ts — types into a real editor and reads back what is there.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DIR = path.join(__dirname, '..', '..', '..', 'tmp', 'typing');
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let count = 0;

/** Opens `text` with the cursor at `|`. */
async function open(text: string): Promise<vscode.TextEditor> {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `Typing${(count += 1)}.ss`);
  fs.writeFileSync(file, text.replace('|', ''));
  const document = await vscode.workspace.openTextDocument(file);
  const editor = await vscode.window.showTextDocument(document);
  const cursor = document.positionAt(text.indexOf('|'));
  editor.selection = new vscode.Selection(cursor, cursor);
  await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  await vscode.commands.executeCommand('vscode.executeFoldingRangeProvider', document.uri);
  return editor;
}

async function expectText(editor: vscode.TextEditor, expected: string): Promise<void> {
  for (let i = 0; i < 20 && editor.document.getText() !== expected; i += 1) {
    await sleep(50);
  }
  assert.strictEqual(editor.document.getText(), expected);
}

async function type(text: string, delay = 60): Promise<void> {
  for (const character of text) {
    await vscode.commands.executeCommand('type', { text: character });
    await sleep(delay);
  }
}

describe('typing closes tags', function () {
  this.timeout(30_000);

  const cases: [string, string, string, string][] = [
    ['an element', '|', '<h1>', '<h1>|</h1>'],
    ['a block', '|', '<% if $A %>', '<% if $A %>|<% end_if %>'],
    ['an element with attributes', '|', '<a href="x">', '<a href="x">|</a>'],
    ['an element before text', '|\n<p>a</p>\n', '<h1>', '<h1>|</h1>\n<p>a</p>\n'],
    ['an element inside one of the same kind', '<div>\n  |\n</div>\n', '<div>', '<div>\n  <div>|</div>\n</div>\n'],
    ['an element inside a block', '<% if $A %>\n  |\n<% end_if %>\n', '<p>', '<% if $A %>\n  <p>|</p>\n<% end_if %>\n'],
    ['two elements in a row', '|', '<b><i>', '<b><i>|</i></b>'],
  ];
  for (const [name, before, typed, after] of cases) {
    it(name, async () => {
      const editor = await open(before);
      await type(typed);
      await expectText(editor, after.replace('|', ''));
      // The reported cursor can lag, so check where the next key goes.
      await type('X');
      await expectText(editor, after.replace('|', 'X'));
    });
    it(`${name}, without pausing`, async () => {
      const editor = await open(before);
      await type(`${typed}Text`, 0);
      await expectText(editor, after.replace('|', 'Text'));
    });
  }
});

describe('typing in a tag name', function () {
  this.timeout(30_000);

  const cases: [string, string, string][] = [
    ['changes the closing tag', '<h1|>$Title</h1>\n', '<h2>$Title</h2>\n'],
    ['changes the opening tag', '<h1>$Title</h1|>\n', '<h2>$Title</h2>\n'],
    [
      'finds the right tag among directives',
      '<h1><% if $A %><h1| class="$B">b</h1><% end_if %></h1>\n',
      '<h1><% if $A %><h2 class="$B">b</h2><% end_if %></h1>\n',
    ],
  ];
  for (const [name, before, after] of cases) {
    it(name, async () => {
      const editor = await open(before);
      await sleep(600); // VS Code looks for the other tag once the cursor has settled.
      await vscode.commands.executeCommand('deleteLeft');
      await type('2');
      await expectText(editor, after);
    });
  }

  it('can be turned off', async () => {
    // The test instance has its own user settings.
    const set = (value?: boolean): Thenable<void> =>
      vscode.workspace
        .getConfiguration('silverstripe')
        .update('autoRename.htmlTags', value, vscode.ConfigurationTarget.Global);
    await set(false);
    try {
      const editor = await open('<h1|>a</h1>\n');
      await sleep(600);
      await vscode.commands.executeCommand('deleteLeft');
      await type('2');
      await sleep(300);
      await expectText(editor, '<h2>a</h1>\n');
    } finally {
      await set(undefined);
    }
  });
});
