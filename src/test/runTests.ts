/**
 * runTests.ts
 *
 * Entry point for the VS Code extension test runner.
 * Uses @vscode/test-electron to launch VS Code with the extension installed
 * and execute the Mocha test suite.
 */

import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  try {
    // The folder containing the extension manifest (package.json).
    const extensionDevelopmentPath = path.resolve(__dirname, '../../');

    // The path to the compiled test suite.
    const extensionTestsPath = path.resolve(__dirname, './suite/index');

    // Download VS Code, unzip it, and run the integration test suite.
    await runTests({ extensionDevelopmentPath, extensionTestsPath });
  } catch (err) {
    console.error('Failed to run tests:', err);
    process.exit(1);
  }
}

main();
