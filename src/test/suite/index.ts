/**
 * index.ts  (test suite runner)
 *
 * Configures Mocha and returns the test runner used by @vscode/test-electron.
 * All *.test.js files inside this directory are discovered automatically.
 */

import * as path from 'path';
import * as fs from 'fs';
// eslint-disable-next-line @typescript-eslint/naming-convention
import Mocha from 'mocha';

export function run(): Promise<void> {
  const mocha = new Mocha({
    ui: 'bdd',
    color: true,
    timeout: 10_000,
  });

  const testsRoot = path.resolve(__dirname, '.');

  return new Promise((resolve, reject) => {
    try {
      const files = fs
        .readdirSync(testsRoot)
        .filter((f) => f.endsWith('.test.js'));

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
