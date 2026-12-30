/**
 * folding.test.ts — collapses a block in a real editor.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const DIR = path.join(__dirname, '..', '..', '..', 'tmp', 'folding');

describe('folding in the editor', function () {
  this.timeout(30_000);

  it('hides the contents of a block but not its closing tag', async () => {
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, 'Fold.ss');
    fs.writeFileSync(file, '<% if $A %>\n  a\n  b\n<% end_if %>\nafter\n');
    const document = await vscode.workspace.openTextDocument(file);
    const editor = await vscode.window.showTextDocument(document);

    // The server may still be starting, so ask until it answers.
    let ranges: vscode.FoldingRange[] = [];
    for (let i = 0; i < 100 && ranges.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      ranges =
        (await vscode.commands.executeCommand<vscode.FoldingRange[]>(
          'vscode.executeFoldingRangeProvider',
          document.uri
        )) ?? [];
    }
    assert.deepStrictEqual(ranges.map((r) => [r.start, r.end]), [[0, 2]]);

    // A fold splits what is visible into a range above it and one below.
    await vscode.commands.executeCommand('editor.fold', { selectionLines: [0] });
    for (let i = 0; i < 50 && editor.visibleRanges.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.deepStrictEqual(
      editor.visibleRanges.map((r) => [r.start.line, r.end.line]),
      [[0, 0], [3, 5]]
    );
  });
});
