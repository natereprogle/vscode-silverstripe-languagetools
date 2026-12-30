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

/** Names the file may have. When a folder has both, the first is used. */
const FILE_NAMES = ['ssconfig.json', 'ssconfig.json5'];

/**
 * Whether a file is a project configuration, going by its name.
 *
 * @param {string} filePath - The file's path.
 * @returns {boolean} True for `ssconfig.json` and `ssconfig.json5`.
 */
export function isProjectConfig(filePath: string): boolean {
  return FILE_NAMES.includes(path.basename(filePath));
}

/** Finds the configuration for a file and remembers what was read. */
export class ProjectConfig {
  /** The workspace folders. Nothing above them is looked at. */
  folders: readonly string[] = [];
  /**
   * Undefined where there is no usable file.
   *
   * Contents by path of the configuration file.
   */
  private readonly cache = new Map<string, unknown>();

  /**
   * Forgets what was read, for when one of the files changes.
   *
   * @returns {void} Nothing.
   */
  invalidate(): void {
    this.cache.clear();
  }

  /**
   * Unchecked contents of the file that applies to `filePath`, if any.
   *
   * @param {string} filePath - The file the settings are for.
   * @returns {unknown} The contents, or undefined when no folder has a usable file.
   */
  forFile(filePath: string): unknown {
    let dir = path.dirname(filePath);
    // Go up one folder at a time, as long as it is still within the workspace.
    while (this.folders.some((f) => dir === f || dir.startsWith(f + path.sep))) {
      const config = this.inFolder(dir);
      if (config !== undefined) {
        return config;
      }
      dir = path.dirname(dir);
    }
    return undefined;
  }

  /**
   * Reads the configuration in one folder.
   *
   * @param {string} dir - The folder.
   * @returns {unknown} The contents, or undefined when it has no usable file.
   */
  private inFolder(dir: string): unknown {
    return FILE_NAMES.map((name) => this.read(path.join(dir, name))).find((config) => config !== undefined);
  }

  /**
   * Reads one file, or takes it from the cache. A missing file is remembered too, so that
   * it is not looked for on every request.
   *
   * @param {string} configPath - The path the file would have.
   * @returns {unknown} The contents, or undefined when it is missing or not valid.
   */
  private read(configPath: string): unknown {
    if (!this.cache.has(configPath)) {
      let config: unknown;
      try {
        config = JSON5.parse(fs.readFileSync(configPath, 'utf-8'));
      } catch (error) {
        // Not having the file is normal. Having one that can't be read is worth a
        // message.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          logError('Could not read the project configuration, so it is ignored.', error, { configPath });
        }
      }
      this.cache.set(configPath, config);
    }
    return this.cache.get(configPath);
  }
}
