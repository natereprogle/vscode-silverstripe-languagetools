/**
 * ssconfig.test.ts — how VS Code treats `ssconfig.json` itself.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DIR = path.join(__dirname, '..', '..', '..', 'tmp', 'config');

describe('ssconfig.json in the editor', function () {
  this.timeout(30_000);

  it('allows comments and flags unknown names', async () => {
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, 'ssconfig.json');
    fs.writeFileSync(file, '{\n  // A comment\n  "diagnostics": { "htmlComments": "off", "nope": "off", },\n}\n');
    const document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
    // VS Code reports comments in plain `json` files.
    assert.strictEqual(document.languageId, 'jsonc');

    // The schema is checked in the background, so wait for the first problem.
    let problems: vscode.Diagnostic[] = [];
    for (let i = 0; i < 100 && problems.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      problems = vscode.languages.getDiagnostics(document.uri);
    }
    assert.deepStrictEqual(problems.map((p) => document.getText(p.range)), ['"nope"']);
  });
});
