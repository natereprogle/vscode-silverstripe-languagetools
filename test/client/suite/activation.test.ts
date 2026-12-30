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

/**
 * Waits until a file has diagnostics of ours.
 *
 * @param {vscode.Uri} uri - The file.
 * @param {number} timeoutMs - How long to wait, in milliseconds.
 * @returns {Promise<vscode.Diagnostic[]>} The diagnostics, or an empty list if none came
 *   in time.
 */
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
  // Out of time, so give what there is now.  The caller decides what that means.
  return vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'silverstripe');
}

/**
 * Waits for a while.
 *
 * @param {number} ms - Milliseconds.
 * @returns {Promise<void>} Resolves after that time.
 */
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
    // Compiled output folder, which git ignores.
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

  it('does NOT publish unclosed diagnostic for `<% uncached %>...<% end_uncached %>`', async () => {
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

  it('applies a changed diagnostics setting to open templates', async () => {
    const fs = await import('fs/promises');
    const tmpDir = path.join(__dirname, '..', '..', '..', 'tmp');
    const filePath = path.join(tmpDir, 'backslash.ss');
    await fs.mkdir(tmpDir, { recursive: true });
    await fs.writeFile(filePath, '<script>/\\d/</script>\n', 'utf-8');
    const uri = vscode.Uri.file(filePath);
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));

    /**
     * The severity of each backslash warning on the file.
     *
     * @returns {vscode.DiagnosticSeverity[]} One entry for each warning.
     */
    const severities = (): vscode.DiagnosticSeverity[] =>
      vscode.languages
        .getDiagnostics(uri)
        .filter((d) => d.code === 'SS_W003')
        .map((d) => d.severity);
    /**
     * Waits until the backslash warnings have these severities.
     *
     * @param {vscode.DiagnosticSeverity[]} expected - The severities, or an empty list
     *   for no warnings.
     * @returns {Promise<void>} Resolves once they match.
     * @throws {AssertionError} If they still differ after five seconds.
     */
    const waitFor = async (expected: vscode.DiagnosticSeverity[]): Promise<void> => {
      for (let i = 0; i < 50 && severities().join() !== expected.join(); i += 1) {
        await sleep(100);
      }
      assert.deepStrictEqual(severities(), expected);
    };
    // The test instance has its own user settings.
    /**
     * Changes the level of the backslash rule.
     *
     * @param {string} value - The level, or undefined to go back to the default.
     * @returns {Thenable<void>} Resolves once the setting is saved.
     */
    const set = (value?: string): Thenable<void> =>
      vscode.workspace
        .getConfiguration('silverstripe')
        .update('diagnostics.backslashes', value, vscode.ConfigurationTarget.Global);

    await waitFor([vscode.DiagnosticSeverity.Warning]);
    try {
      await set('hint');
      await waitFor([vscode.DiagnosticSeverity.Hint]);
      await set('off');
      await waitFor([]);
    } finally {
      await set(undefined);
    }
  });
});
