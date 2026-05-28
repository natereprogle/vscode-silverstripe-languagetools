/**
 * activation.test.ts
 *
 * Boots the extension, opens a SilverStripe document, and checks that:
 *   - The extension activated.
 *   - The contributed commands are registered.
 *   - The language server publishes diagnostics for an obviously broken file.
 *
 * This exercises the LSP client → server round trip inside a real VS Code
 * instance.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';

const EXTENSION_ID = 'natereprogle.silverstripe-language-tools';

async function waitForDiagnostics(
  uri: vscode.Uri,
  timeoutMs: number
): Promise<vscode.Diagnostic[]> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const diags = vscode.languages.getDiagnostics(uri);
    const ssDiags = diags.filter((d) => d.source === 'silverstripe');
    if (ssDiags.length > 0) {
      return ssDiags;
    }
    await sleep(150);
  }
  return vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'silverstripe');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Extension activation', function () {
  this.timeout(60_000);

  it('activates and exposes its commands', async () => {
    const ext = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(ext, `extension ${EXTENSION_ID} was not found`);
    await ext!.activate();
    assert.strictEqual(ext!.isActive, true);

    const commands = await vscode.commands.getCommands(true);
    assert.ok(
      commands.includes('silverstripe.forceFormat'),
      '"silverstripe.forceFormat" command should be registered.'
    );
    assert.ok(
      commands.includes('silverstripe.reindexProject'),
      '"silverstripe.reindexProject" command should be registered.'
    );
  });

  it('publishes diagnostics for an unclosed if block', async () => {
    const tmpDir = path.join(__dirname, '..', '..', '..', 'tmp');
    const filePath = path.join(tmpDir, 'unclosed-broken.ss');
    try {
      const fs = await import('fs/promises');
      await fs.mkdir(tmpDir, { recursive: true });
      await fs.writeFile(filePath, '<% if $X %>\n<p>hi</p>\n', 'utf-8');
    } catch (error) {
      assert.fail(`Failed to write fixture: ${(error as Error).message}`);
    }

    const uri = vscode.Uri.file(filePath);
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);

    const diags = await waitForDiagnostics(uri, 8000);
    assert.ok(
      diags.some((d) => String(d.code) === 'SS_E001'),
      `expected SS_E001 diagnostic; got ${JSON.stringify(diags.map((d) => d.code))}`
    );
  });

  it('does NOT publish unclosed diagnostic for `<% uncached %>...<% end_uncached %>` (BUG A regression)', async () => {
    const tmpDir = path.join(__dirname, '..', '..', '..', 'tmp');
    const filePath = path.join(tmpDir, 'uncached-balanced.ss');
    const fs = await import('fs/promises');
    await fs.mkdir(tmpDir, { recursive: true });
    await fs.writeFile(
      filePath,
      '<% uncached %>\n<p>fresh</p>\n<% end_uncached %>\n',
      'utf-8'
    );

    const uri = vscode.Uri.file(filePath);
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);

    // Allow the diagnostic pipeline some settle time.
    await sleep(1500);
    const diags = vscode.languages
      .getDiagnostics(uri)
      .filter((d) => d.source === 'silverstripe');
    assert.deepStrictEqual(
      diags.map((d) => d.code),
      [],
      `expected no SilverStripe diagnostics for balanced uncached block; got ${JSON.stringify(diags.map((d) => d.code))}`
    );
  });
});
