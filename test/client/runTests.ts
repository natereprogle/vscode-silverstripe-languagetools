/**
 * runTests.ts — entry point for the VS Code extension host tests.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  try {
    const extensionDevelopmentPath = path.resolve(__dirname, '..', '..', '..');
    const extensionTestsPath = path.resolve(__dirname, 'suite');
    // A copy, because the tests change the workspace settings.
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-client-'));
    fs.cpSync(path.join(extensionDevelopmentPath, 'test', 'fixtures', 'site'), site, { recursive: true });
    try {
      await runTests({ extensionDevelopmentPath, extensionTestsPath, launchArgs: [site] });
    } finally {
      fs.rmSync(site, { recursive: true, force: true });
    }
  } catch (err) {
    console.error('Failed to run tests:', err);
    process.exit(1);
  }
}

main();
