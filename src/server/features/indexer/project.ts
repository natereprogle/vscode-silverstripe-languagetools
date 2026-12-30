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

import type { IndexingStatus } from '../../../shared/protocol';
import { logError, logInfo } from '../../logger';
import type { IndexerSettings } from '../../settings';
import { TemplateModel } from '../template/templateModel';
import { PhpIndex } from './phpIndex';
import { TemplateIndex } from './templateIndex';
import { TranslationIndex, isTranslationFile } from './translationIndex';
import { UsageIndex } from './usageIndex';

/** A file that was created, changed or deleted on disk. */
export interface FileChange {
  filePath: string;
  deleted: boolean;
}

/** What a rebuild found, for the log and the reindex command. */
export interface IndexStats {
  classCount: number;
  templateCount: number;
  durationMs: number;
}

/** Never searched, whatever the settings say. */
const ALWAYS_IGNORED = ['**/node_modules/**', '**/.git/**', '**/silverstripe-cache/**'];
/** Where SilverStripe keeps its templates, YAML config and translations. */
const TEMPLATE_GLOB = '**/templates/**/*.ss';
const CONFIG_GLOB = '**/_config/**/*.{yml,yaml}';
const LANG_GLOB = '**/lang/*.{yml,yaml}';
/** Rewritten by Composer whenever packages are installed, updated or removed. */
const COMPOSER_MANIFEST = path.join('vendor', 'composer', 'installed.json');
/** How many files are read at the same time. */
const READ_BATCH = 64;
/** Past this many changes (a branch switch), starting over is cheaper. */
const REBUILD_THRESHOLD = 200;

/** The indexes of the open workspace, and everything that reads or updates them. */
export class Project {
  /**
   * The indexes are empty until the first build, and replaced as a whole by each
   * rebuild.
   */
  php = new PhpIndex();
  templates = new TemplateIndex();
  translations = new TranslationIndex();
  model = new TemplateModel(this.php, this.templates, []);
  /** Where members and includes are used.  Replaced whenever an index changes. */
  usages = new UsageIndex(this.model, this.templates);

  folders: readonly string[] = [];
  private settings: IndexerSettings | null = null;
  /** Ends when all the work queued so far is done. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Resolves `ready`.  Assigned while `ready` is created, just below. */
  private markReady!: () => void;
  /** Resolves once the first build finishes.  Never rejects. */
  readonly ready = new Promise<void>((resolve) => (this.markReady = resolve));

  /**
   * Create an empty project.  {@link configure} starts the first build.
   *
   * @param {() => void} onUpdate - Called after the indexes change.
   * @param {(status: IndexingStatus) => void} onProgress - Called when a full build starts
   *   and ends.
   */
  constructor(
    private readonly onUpdate: () => void = () => undefined,
    private readonly onProgress: (status: IndexingStatus) => void = () => undefined
  ) {}

  /**
   * Whether PHP is indexed, and so whether a missing class means anything.
   *
   * @returns {boolean} True once PHP indexing is on and at least one class was found.
   */
  get knowsPhp(): boolean {
    return this.phpEnabled && this.php.size > 0;
  }

  /**
   * Set what to index.  Rebuilds only when something actually changed.
   *
   * @param {string[]} folders - Paths of the workspace folders.
   * @param {IndexerSettings} settings - What the user wants indexed.
   * @returns {Promise<void>} Nothing.  Resolves when any rebuild is done.
   */
  async configure(folders: string[], settings: IndexerSettings): Promise<void> {
    // Compared as text, because the settings are a new object each time.
    const before = JSON.stringify([this.folders, this.settings]);
    this.folders = [...folders];
    this.settings = settings;
    if (JSON.stringify([this.folders, this.settings]) !== before) {
      await this.rebuild();
    }
  }

  /**
   * Index everything from scratch.  The new indexes replace the old ones only when
   * complete, so requests in the meantime get the old answers.  If it fails, the error
   * is logged and the old indexes stay.
   *
   * @returns {Promise<IndexStats>} The size of the indexes afterwards, and how long it
   *   took.
   */
  rebuild(): Promise<IndexStats> {
    return this.enqueue(async () => {
      const startedAt = Date.now();
      let hasFailed = false;
      this.onProgress({ state: 'started' });
      // Build into new indexes, next to the ones in use.
      const php = new PhpIndex();
      const templates = new TemplateIndex();
      const translations = new TranslationIndex();
      try {
        for (const folder of this.folders) {
          await this.indexFolder(folder, { php, templates, translations });
        }
        // All folders are done: switch over, and rebuild what refers to the indexes.
        this.php = php;
        this.templates = templates;
        this.translations = translations;
        this.model = new TemplateModel(php, templates, this.folders);
        this.usages = new UsageIndex(this.model, templates);
      } catch (error) {
        hasFailed = true;
        logError('Indexing failed.', error);
      }
      // Also after a failure, so that nothing waits forever for the first build.
      this.markReady();
      const stats = {
        classCount: this.php.size,
        templateCount: this.templates.size,
        durationMs: Date.now() - startedAt,
      };
      logInfo('Project indexed.', { ...stats });
      this.onProgress(hasFailed ? { state: 'failed' } : { state: 'finished', result: stats });
      this.onUpdate();
      return stats;
    });
  }

  /**
   * Apply changes on disk, or rebuild when there are many or Composer ran.
   *
   * @param {readonly FileChange[]} changes - What the file watcher reported.
   * @returns {Promise<void>} Nothing.  Resolves when the changes are in the indexes.
   */
  async filesChanged(changes: readonly FileChange[]): Promise<void> {
    // Not configured yet.  The first build will read these files anyway.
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
    // A few changes: update the indexes in place.
    await this.enqueue(async () => {
      let updated = false;
      for (const change of changes) {
        // `applyChange` comes first, so that it runs for every file.
        updated = (await this.applyChange(change)) || updated;
      }
      if (updated) {
        // One change can alter what a name means anywhere, so uses are found anew.
        this.usages = new UsageIndex(this.model, this.templates);
        this.onUpdate();
      }
    });
  }

  /**
   * Run `work` after everything already queued.  A failure is passed to the caller but
   * does not stop the queue.
   *
   * @param {() => Promise<T>} work - What to run.
   * @returns {Promise<T>} What `work` gives.
   * @throws {Error} Rejects with whatever `work` rejects with.
   */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    // The queue continues from a promise that can't reject.
    this.queue = result.catch((error) => logError('Index update failed.', error));
    return result;
  }

  /**
   * Update the indexes for one file.
   *
   * @param {FileChange} change - The file, and whether it was deleted.
   * @returns {Promise<boolean>} Whether the indexes may now give different answers.
   */
  private async applyChange({ filePath, deleted }: FileChange): Promise<boolean> {
    if (deleted) {
      // Removing a file that an index does not have is harmless, so tell them all.
      const known = this.php.hasFile(filePath) || this.templates.get(filePath) !== undefined;
      this.php.removeFile(filePath);
      this.templates.delete(filePath);
      this.translations.delete(filePath);
      // The PHP index can't say whether it had a config file, so assume it did.
      return known || /\.ya?ml$/.test(filePath);
    }
    // Loaded-on-demand vendor files stay current too; other vendor files don't matter.
    const isKnown =
      this.php.hasFile(filePath) || this.templates.get(filePath) || this.translations.has(filePath);
    if (!isKnown && !(await this.covers(filePath))) {
      return false;
    }
    // Adding a file again replaces what was known about it.
    await addFiles([filePath], this);
    return true;
  }

  /**
   * Whether a full build would pick this file up.
   *
   * @param {string} filePath - Path of a file that is not in any index yet.
   * @returns {Promise<boolean>} True if it is inside a workspace folder and the settings
   *   include it.
   */
  private async covers(filePath: string): Promise<boolean> {
    const folder = this.folders.find((f) => filePath.startsWith(f + path.sep));
    if (!folder) {
      return false;
    }
    // Settings and patterns use `/` on every system.
    const relative = path.relative(folder, filePath).split(path.sep).join('/');
    const { includeFolders } = this.settings!;
    // PHP depends on the settings; anything else on its place in the project.
    if (relative.endsWith('.php')) {
      if (!this.phpEnabled) {
        return false;
      }
      // Listed folders replace the usual search, and exclusions don't apply to them.
      if (includeFolders.length > 0) {
        return includeFolders.some((f) => relative.startsWith(`${trimSlashes(f)}/`));
      }
    } else if (!/(?:^|\/)(?:templates\/.*\.ss|_config\/.*\.ya?ml|lang\/[^/]*\.ya?ml)$/.test(relative)) {
      return false;
    }
    // Let the same library as a full build decide whether an exclusion applies.
    const matches = await fastGlob(fastGlob.escapePath(relative), {
      cwd: folder,
      ignore: this.ignorePatterns(relative.endsWith('.php')),
    });
    return matches.length > 0;
  }

  /**
   * Whether the user agreed to index PHP.  Unanswered counts as no.
   *
   * @returns {boolean} True when indexing is on.
   */
  private get phpEnabled(): boolean {
    return this.settings?.enabled === true;
  }

  /**
   * Templates and config from `vendor/` are found by package instead: see
   * {@link indexFolder}.
   *
   * @param {boolean} forPhp - Whether the search is for PHP files, which may include
   *   `vendor/`.
   * @returns {string[]} Patterns to leave out of a search.
   */
  private ignorePatterns(forPhp: boolean): string[] {
    return [
      ...ALWAYS_IGNORED,
      ...this.settings!.exclude,
      ...(forPhp && this.settings!.includeVendor ? [] : ['**/vendor/**']),
    ];
  }

  /**
   * Finds and reads the files of one workspace folder and its installed packages.
   *
   * @param {string} folder - Path of the workspace folder.
   * @param {Indexes} indexes - The indexes to fill.
   * @returns {Promise<void>} Nothing.  Resolves when every file was read.
   */
  private async indexFolder(folder: string, indexes: Indexes): Promise<void> {
    const { php } = indexes;
    const { includeFolders, locale } = this.settings!;
    /**
     * Search for files, skipping folders that can't be read.
     *
     * @param {string[]} patterns - Glob patterns to look for.
     * @param {string[]} ignore - Glob patterns to leave out.
     * @param {string} cwd - Where to search; the workspace folder unless given.
     * @returns {Promise<string[]>} Absolute paths.
     */
    const find = (patterns: string[], ignore: string[], cwd = folder): Promise<string[]> =>
      fastGlob(patterns, { cwd, ignore, absolute: true, followSymbolicLinks: false, suppressErrors: true });

    // No PHP without permission, then the listed folders, then everything.
    const phpFiles = !this.phpEnabled
      ? []
      : includeFolders.length > 0
        ? await find(includeFolders.map((f) => `${trimSlashes(f)}/**/*.php`), [])
        : await find(['**/*.php'], this.ignorePatterns(true));
    const others = await find([TEMPLATE_GLOB, CONFIG_GLOB, LANG_GLOB], this.ignorePatterns(false));

    // The site may be the workspace folder itself or sit just below it.
    const manifests = await find(
      ['', '*/', '*/*/'].map((p) => `${p}vendor/composer/installed.json`),
      ALWAYS_IGNORED
    );
    for (const manifest of manifests) {
      // Vendor classes are not read here, only made available to load when needed.
      if (this.phpEnabled) {
        php.addComposerRoot(path.resolve(path.dirname(manifest), '..', '..'));
      }
      // Templates, config and translations of packages are read right away.
      for (const packageDir of await silverStripePackages(manifest)) {
        others.push(
          ...(await find(
            [
              'templates/**/*.ss',
              'themes/*/templates/**/*.ss',
              '_config/**/*.{yml,yaml}',
              // Packages ship around a hundred languages; one is enough here.
              ...new Set(['lang/en.yml', `lang/${fastGlob.escapePath(locale)}.yml`]),
            ],
            [],
            packageDir
          ))
        );
      }
    }
    await addFiles([...phpFiles, ...others].map((f) => path.normalize(f)), indexes);
  }
}

/** The indexes that are filled from files. */
type Indexes = Pick<Project, 'php' | 'templates' | 'translations'>;

/**
 * Reads files in batches, so as not to open too many at once, and hands each to its
 * index.
 *
 * @param {string[]} files - Paths of the files.
 * @param {Indexes} indexes - The indexes to add them to.
 * @returns {Promise<void>} Nothing.  Resolves when every file was handled.
 */
async function addFiles(files: string[], { php, templates, translations }: Indexes): Promise<void> {
  for (let i = 0; i < files.length; i += READ_BATCH) {
    await Promise.all(
      files.slice(i, i + READ_BATCH).map(async (filePath) => {
        let content: string;
        try {
          content = await fs.promises.readFile(filePath, 'utf-8');
        } catch {
          return; // Deleted or unreadable since it was listed.
        }
        // Only four kinds of file get here, so what is left at the end is config.
        if (filePath.endsWith('.php')) {
          php.addFile(filePath, content);
        } else if (filePath.endsWith('.ss')) {
          templates.set(filePath, content);
        } else if (isTranslationFile(filePath)) {
          translations.set(filePath, content);
        } else {
          php.addConfigFile(filePath, content);
        }
      })
    );
  }
}

/**
 * Directories of the installed packages that SilverStripe loads templates from.
 *
 * @param {string} manifest - Path of Composer's `installed.json`.
 * @returns {Promise<string[]>} Absolute paths; none when the manifest can't be read.
 */
async function silverStripePackages(manifest: string): Promise<string[]> {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(manifest, 'utf-8'));
    // Composer 1 wrote a plain list, and Composer 2 puts it under `packages`.
    const packages: Record<string, unknown>[] = Array.isArray(parsed) ? parsed : parsed.packages;
    // Covers types such as `silverstripe-vendormodule` and `silverstripe-theme`.
    // Install paths are relative to the manifest.
    return packages
      .filter((p) => String(p.type).startsWith('silverstripe') && p['install-path'])
      .map((p) => path.resolve(path.dirname(manifest), String(p['install-path'])));
  } catch {
    return [];
  }
}

/**
 * Allow a folder to be written as `/app/` or `app`.
 *
 * @param {string} folder - A folder as written in the settings.
 * @returns {string} It without slashes at either end.
 */
function trimSlashes(folder: string): string {
  return folder.replace(/^\/+|\/+$/g, '');
}
