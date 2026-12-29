/**
 * projectConfig.ts
 *
 * Finds and reads `ssconfig.json`, which lets a project share its diagnostic
 * levels and formatting.  The names match the editor's `silverstripe.*` settings:
 *
 *     { "diagnostics": { "htmlComments": "off" } }
 *
 * It is read as JSON5, so comments are fine, and may be named `ssconfig.json5`.
 * The nearest file above a template is used, up to the workspace folder.
 * `settings.ts` checks the values and puts them over the editor's.
 */

import * as fs from 'fs';
import * as path from 'path';
import JSON5 from 'json5';

import { logError } from './logger';

const FILE_NAMES = ['ssconfig.json', 'ssconfig.json5'];

export function isProjectConfig(filePath: string): boolean {
  return FILE_NAMES.includes(path.basename(filePath));
}

export class ProjectConfig {
  folders: readonly string[] = [];
  /** Undefined where there is no usable file. */
  private readonly cache = new Map<string, unknown>();

  invalidate(): void {
    this.cache.clear();
  }

  /** Unchecked contents of the file that applies to `filePath`, if any. */
  forFile(filePath: string): unknown {
    let dir = path.dirname(filePath);
    while (this.folders.some((f) => dir === f || dir.startsWith(f + path.sep))) {
      const config = this.inFolder(dir);
      if (config !== undefined) {
        return config;
      }
      dir = path.dirname(dir);
    }
    return undefined;
  }

  private inFolder(dir: string): unknown {
    return FILE_NAMES.map((name) => this.read(path.join(dir, name))).find((config) => config !== undefined);
  }

  private read(configPath: string): unknown {
    if (!this.cache.has(configPath)) {
      let config: unknown;
      try {
        config = JSON5.parse(fs.readFileSync(configPath, 'utf-8'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          logError('Could not read the project configuration, so it is ignored.', error, { configPath });
        }
      }
      this.cache.set(configPath, config);
    }
    return this.cache.get(configPath);
  }
}
