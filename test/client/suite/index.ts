/**
 * index.ts — Mocha runner used by @vscode/test-electron.
 */

import * as path from 'path';
import * as fs from 'fs';
import Mocha from 'mocha';

/**
 * Runs every `.test.js` file next to this one.  VS Code calls this by name.
 *
 * @returns {Promise<void>} Resolves when all tests pass.
 * @throws {Error} Rejects with it if any test fails or the files cannot be read.
 */
export function run(): Promise<void> {
  const mocha = new Mocha({
    ui: 'bdd',
    color: true,
    timeout: 30_000,
  });

  const testsRoot = path.resolve(__dirname, '.');

  return new Promise((resolve, reject) => {
    try {
      const files = fs.readdirSync(testsRoot).filter((f) => f.endsWith('.test.js'));
      for (const f of files) {
        mocha.addFile(path.resolve(testsRoot, f));
      }

      mocha.run((failures) => {
        if (failures > 0) {
          reject(new Error(`${failures} test(s) failed.`));
        } else {
          resolve();
        }
      });
    } catch (err) {
      reject(err);
    }
  });
}
