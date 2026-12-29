/**
 * project.ts
 *
 * Owns the PHP and template indexes for the open workspace and keeps them
 * current from file-watcher events, so there is nothing for the user to run.
 * PHP is only indexed once the user has agreed to it.
 *
 * All work goes through one queue.  A file change that arrives during a
 * rebuild is therefore applied after it, never lost or applied to old data.
 */

import * as fs from 'fs';
import * as path from 'path';
import fastGlob from 'fast-glob';

import { logError, logInfo } from '../../logger';
import type { IndexerSettings } from '../../settings';
import { TemplateModel } from '../template/templateModel';
import { PhpIndex } from './phpIndex';
import { TemplateIndex } from './templateIndex';

export interface FileChange {
  filePath: string;
  deleted: boolean;
}

export interface IndexStats {
  classCount: number;
  templateCount: number;
  durationMs: number;
}

const ALWAYS_IGNORED = ['**/node_modules/**', '**/.git/**', '**/silverstripe-cache/**'];
const TEMPLATE_GLOB = '**/templates/**/*.ss';
const CONFIG_GLOB = '**/_config/**/*.{yml,yaml}';
const COMPOSER_MANIFEST = path.join('vendor', 'composer', 'installed.json');
const READ_BATCH = 64;
/** Past this many changes (a branch switch), starting over is cheaper. */
const REBUILD_THRESHOLD = 200;

export class Project {
  php = new PhpIndex();
  templates = new TemplateIndex();
  model = new TemplateModel(this.php, this.templates, []);

  private folders: string[] = [];
  private settings: IndexerSettings | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private markReady!: () => void;
  /** Resolves once the first build finishes.  Never rejects. */
  readonly ready = new Promise<void>((resolve) => (this.markReady = resolve));

  /** @param onUpdate Called after the indexes change. */
  constructor(private readonly onUpdate: () => void = () => undefined) {}

  /** Set what to index.  Rebuilds only when something actually changed. */
  async configure(folders: string[], settings: IndexerSettings): Promise<void> {
    const before = JSON.stringify([this.folders, this.settings]);
    this.folders = [...folders];
    this.settings = settings;
    if (JSON.stringify([this.folders, this.settings]) !== before) {
      await this.rebuild();
    }
  }

  rebuild(): Promise<IndexStats> {
    return this.enqueue(async () => {
      const startedAt = Date.now();
      const php = new PhpIndex();
      const templates = new TemplateIndex();
      try {
        for (const folder of this.folders) {
          await this.indexFolder(folder, php, templates);
        }
        this.php = php;
        this.templates = templates;
        this.model = new TemplateModel(php, templates, this.folders);
      } catch (error) {
        logError('Indexing failed.', error);
      }
      this.markReady();
      const stats = {
        classCount: this.php.size,
        templateCount: this.templates.size,
        durationMs: Date.now() - startedAt,
      };
      logInfo('Project indexed.', { ...stats });
      this.onUpdate();
      return stats;
    });
  }

  async filesChanged(changes: readonly FileChange[]): Promise<void> {
    if (!this.settings) {
      return;
    }
    if (
      changes.length > REBUILD_THRESHOLD ||
      changes.some((c) => c.filePath.endsWith(COMPOSER_MANIFEST))
    ) {
      await this.rebuild();
      return;
    }
    await this.enqueue(async () => {
      let updated = false;
      for (const change of changes) {
        updated = (await this.applyChange(change)) || updated;
      }
      if (updated) {
        this.onUpdate();
      }
    });
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch((error) => logError('Index update failed.', error));
    return result;
  }

  private async applyChange({ filePath, deleted }: FileChange): Promise<boolean> {
    if (deleted) {
      const known = this.php.hasFile(filePath) || this.templates.get(filePath) !== undefined;
      this.php.removeFile(filePath);
      this.templates.delete(filePath);
      return known || /\.ya?ml$/.test(filePath);
    }
    // Loaded-on-demand vendor files stay current too; other vendor files don't matter.
    if (!this.php.hasFile(filePath) && !this.templates.get(filePath) && !(await this.covers(filePath))) {
      return false;
    }
    await addFiles([filePath], this.php, this.templates);
    return true;
  }

  /** Whether a full build would pick this file up. */
  private async covers(filePath: string): Promise<boolean> {
    const folder = this.folders.find((f) => filePath.startsWith(f + path.sep));
    if (!folder) {
      return false;
    }
    const relative = path.relative(folder, filePath).split(path.sep).join('/');
    const { includeFolders } = this.settings!;
    if (relative.endsWith('.php')) {
      if (!this.phpEnabled) {
        return false;
      }
      if (includeFolders.length > 0) {
        return includeFolders.some((f) => relative.startsWith(`${trimSlashes(f)}/`));
      }
    } else if (!/(?:^|\/)(?:templates\/.*\.ss|_config\/.*\.ya?ml)$/.test(relative)) {
      return false;
    }
    const matches = await fastGlob(fastGlob.escapePath(relative), {
      cwd: folder,
      ignore: this.ignorePatterns(relative.endsWith('.php')),
    });
    return matches.length > 0;
  }

  private get phpEnabled(): boolean {
    return this.settings?.enabled === true;
  }

  private ignorePatterns(forPhp: boolean): string[] {
    return [
      ...ALWAYS_IGNORED,
      ...this.settings!.exclude,
      ...(forPhp && this.settings!.includeVendor ? [] : ['**/vendor/**']),
    ];
  }

  private async indexFolder(folder: string, php: PhpIndex, templates: TemplateIndex): Promise<void> {
    const { includeFolders } = this.settings!;
    const find = (patterns: string[], ignore: string[], cwd = folder): Promise<string[]> =>
      fastGlob(patterns, { cwd, ignore, absolute: true, followSymbolicLinks: false, suppressErrors: true });

    const phpFiles = !this.phpEnabled
      ? []
      : includeFolders.length > 0
        ? await find(includeFolders.map((f) => `${trimSlashes(f)}/**/*.php`), [])
        : await find(['**/*.php'], this.ignorePatterns(true));
    const others = await find([TEMPLATE_GLOB, CONFIG_GLOB], this.ignorePatterns(false));

    // The site may be the workspace folder itself or sit just below it.
    const manifests = await find(
      ['', '*/', '*/*/'].map((p) => `${p}vendor/composer/installed.json`),
      ALWAYS_IGNORED
    );
    for (const manifest of manifests) {
      if (this.phpEnabled) {
        php.addComposerRoot(path.resolve(path.dirname(manifest), '..', '..'));
      }
      for (const packageDir of await silverStripePackages(manifest)) {
        others.push(
          ...(await find(['templates/**/*.ss', 'themes/*/templates/**/*.ss', '_config/**/*.{yml,yaml}'], [], packageDir))
        );
      }
    }
    await addFiles([...phpFiles, ...others].map((f) => path.normalize(f)), php, templates);
  }
}

async function addFiles(files: string[], php: PhpIndex, templates: TemplateIndex): Promise<void> {
  for (let i = 0; i < files.length; i += READ_BATCH) {
    await Promise.all(
      files.slice(i, i + READ_BATCH).map(async (filePath) => {
        let content: string;
        try {
          content = await fs.promises.readFile(filePath, 'utf-8');
        } catch {
          return; // Deleted or unreadable since it was listed.
        }
        if (filePath.endsWith('.php')) {
          php.addFile(filePath, content);
        } else if (filePath.endsWith('.ss')) {
          templates.set(filePath, content);
        } else {
          php.addConfigFile(filePath, content);
        }
      })
    );
  }
}

/** Directories of the installed packages that SilverStripe loads templates from. */
async function silverStripePackages(manifest: string): Promise<string[]> {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(manifest, 'utf-8'));
    const packages: Record<string, unknown>[] = Array.isArray(parsed) ? parsed : parsed.packages;
    return packages
      .filter((p) => String(p.type).startsWith('silverstripe') && p['install-path'])
      .map((p) => path.resolve(path.dirname(manifest), String(p['install-path'])));
  } catch {
    return [];
  }
}

function trimSlashes(folder: string): string {
  return folder.replace(/^\/+|\/+$/g, '');
}
