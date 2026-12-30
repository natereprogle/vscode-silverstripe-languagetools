/**
 * runTests.ts — entry point for the VS Code extension host tests.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

/**
 * Starts VS Code with the extension on a copy of the fixture site, and runs the suite in
 * it.  Exits with code 1 when anything fails.
 *
 * @returns {Promise<void>} Resolves once VS Code has closed and the temporary folders are
 *   gone.
 */
async function main(): Promise<void> {
  try {
    // This file runs from `out-test-client/test/client`, three levels below the root.
    const extensionDevelopmentPath = path.resolve(__dirname, '..', '..', '..');
    const extensionTestsPath = path.resolve(__dirname, 'suite');
    // A copy, because the tests change the workspace settings.
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-client-'));
    fs.cpSync(path.join(extensionDevelopmentPath, 'test', 'fixtures', 'site'), site, { recursive: true });
    // The default is below this folder, where a long path breaks VS Code's socket.
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-vs-'));
    try {
      await runTests({
        extensionDevelopmentPath,
        extensionTestsPath,
        launchArgs: [
          site,
          `--user-data-dir=${profile}`,
          // Chromium slows the timers of a hidden or covered window to about one a second.
          // VS Code then looks for the matching tag too late for the tests that need it.
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows',
        ],
      });
    } finally {
      fs.rmSync(profile, { recursive: true, force: true });
      fs.rmSync(site, { recursive: true, force: true });
    }
  } catch (err) {
    console.error('Failed to run tests:', err);
    process.exit(1);
  }
}

main();
