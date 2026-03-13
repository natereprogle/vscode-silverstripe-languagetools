/**
 * indexerManager.ts
 *
 * Manages the lifecycle of the PHP project indexer:
 *
 *  - Detects whether the workspace is a SilverStripe project (presence of a
 *    `silverstripe/*` dependency in `composer.json`).
 *  - Prompts the user once to enable indexing if they haven't been asked before.
 *  - Starts/stops the index build, shows VS Code progress notifications, and
 *    persists the index to `globalStorageUri` for fast restart.
 *  - Listens to `.php` file saves and performs incremental index updates.
 *  - Listens to `.ss` template saves and reindexes the PHP files that correspond
 *    to those templates (debounced, background, no user notification).
 *  - Registers the `silverstripe.reindexProject` command.
 *  - Exposes `getIndex()` for the definition provider.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import {
  buildIndex,
  updateIndexForFile,
  serialiseIndex,
  deserialiseIndex,
  type PhpIndex,
  type IndexOptions,
} from '../indexer/phpIndexer';
import {
  resolveClassCandidates,
  parseUsedByDirective,
  resolveUsedByPaths,
} from '../indexer/ssClassResolver';
import { logDebug, logError, logInfo, logWarn } from '../logger';

const CACHE_FILENAME = 'phpIndex.json';
const CONFIG_SECTION = 'silverstripe.index';
const PROMPT_ASKED_KEY = 'silverstripe.index.promptAnswered';

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Initialise the indexer subsystem and register all associated commands and
 * event listeners.
 *
 * @param context - The VS Code extension context.
 * @returns A `getIndex` function the definition provider should call to obtain
 *   the current index snapshot (returns `null` when indexing is disabled or not
 *   yet complete).
 */
export function registerIndexerSupport(
  context: vscode.ExtensionContext
): () => PhpIndex | null {
  const manager = new IndexerManager(context);
  void manager.initialise().catch((error) => {
    logError('Indexer initialisation failed.', error);
  });
  return () => manager.getIndex();
}

// ─── IndexerManager class ─────────────────────────────────────────────────────

class IndexerManager {
  private index: PhpIndex | null = null;
  private cancellationSource: vscode.CancellationTokenSource | null = null;
  /** Debounce timers keyed by SS template path for background reindex. */
  private ssReindexTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  getIndex(): PhpIndex | null {
    return this.index;
  }

  async initialise(): Promise<void> {
    logInfo('Initialising indexer subsystem.');

    // Register the manual re-index command first so it is always available.
    this.context.subscriptions.push(
      vscode.commands.registerCommand('silverstripe.reindexProject', async () => {
        const enabled = this.isIndexingEnabled();
        if (!enabled) {
          const answer = await vscode.window.showInformationMessage(
            'SilverStripe indexing is currently disabled. Enable it now?',
            'Enable',
            'Cancel'
          );
          if (answer !== 'Enable') {
            logInfo('User cancelled manual reindex enable prompt.');
            return;
          }
          await vscode.workspace
            .getConfiguration(CONFIG_SECTION)
            .update('enabled', true, vscode.ConfigurationTarget.Workspace);
        }
        try {
          await this.startIndexing();
        } catch (error) {
          logError('Manual reindex command failed.', error);
        }
      })
    );

    // Listen for PHP file saves to perform incremental updates.
    this.context.subscriptions.push(
      vscode.workspace.onDidSaveTextDocument(async (doc) => {
        if (doc.languageId !== 'php' && !doc.uri.fsPath.endsWith('.php')) {
          return;
        }
        if (!this.isIndexingEnabled() || this.index === null) {
          return;
        }
        try {
          await updateIndexForFile(this.index, doc.uri.fsPath);
          logDebug('Incremental PHP file reindex completed.', { filePath: doc.uri.fsPath });
        } catch (error) {
          logWarn('Incremental PHP file reindex failed.', { filePath: doc.uri.fsPath });
          logError('Incremental PHP file reindex failed with error.', error, {
            filePath: doc.uri.fsPath,
          });
        }
      })
    );

    // Listen for SS template saves and reindex the related PHP files after a
    // short delay (debounced so rapid saves don't thrash the file system).
    this.context.subscriptions.push(
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (!doc.uri.fsPath.endsWith('.ss')) { return; }
        if (!this.isIndexingEnabled() || this.index === null) { return; }
        this.scheduleRelatedReindex(doc);
      })
    );

    // Keep runtime index state in sync with settings toggles.
    this.context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration(async (event) => {
        if (!event.affectsConfiguration(`${CONFIG_SECTION}.enabled`)) {
          return;
        }

        if (this.isIndexingEnabled()) {
          logInfo('Indexer enabled via configuration change.');
          try {
            await this.startIndexingWithCachedFallback();
          } catch (error) {
            logError('Failed to start indexer after enabling configuration.', error);
          }
        } else {
          logInfo('Indexer disabled via configuration change.');
          this.invalidateIndex();
        }
      })
    );

    // Check if we should auto-prompt.
    if (!isSilverStripeProject()) {
      logDebug('Workspace is not detected as SilverStripe project; skipping indexer prompt.');
      return;
    }

    const promptAnswered = this.context.globalState.get<boolean>(PROMPT_ASKED_KEY, false);

    if (!promptAnswered) {
      logDebug('Prompting user to enable indexing for first time.');
      await this.promptEnableIndexing();
      return;
    }

    // User has previously answered — honour their stored preference.
    if (this.isIndexingEnabled()) {
      await this.startIndexingWithCachedFallback();
    }
    // If disabled, do nothing — we will show a message lazily when the user
    // tries to use Go to Definition (handled in definitionProvider.ts returning
    // undefined which triggers VS Code's default "No definition found").
  }

  // ─── Indexing-enabled helpers ───────────────────────────────────────────────

  // ─── SS template → related PHP file reindex ─────────────────────────────────

  /**
   * Schedule a debounced reindex of PHP files related to the given SS template.
   * Multiple saves within 2 s are coalesced into a single reindex pass.
   */
  private scheduleRelatedReindex(doc: vscode.TextDocument): void {
    const fsPath = doc.uri.fsPath;
    const prev = this.ssReindexTimers.get(fsPath);
    if (prev !== undefined) { clearTimeout(prev); }

    logDebug('Scheduling related PHP reindex for SS template.', {
      templatePath: fsPath,
      replacedPendingTimer: prev !== undefined,
    });

    const timer = setTimeout(() => {
      this.ssReindexTimers.delete(fsPath);
      void this.reindexRelatedPhpFiles(doc);
    }, 2000);

    this.ssReindexTimers.set(fsPath, timer);
  }

  /**
   * Resolve the PHP files that correspond to a changed SS template and
   * update the index for each one.
   *
   * Two discovery paths are used:
   *  1. SilverStripe naming convention (`templates/ClassName.ss` → `ClassName`).
   *  2. The `<%-- used-by: ... --%>` directive on line 1 of the template.
   */
  private async reindexRelatedPhpFiles(doc: vscode.TextDocument): Promise<void> {
    if (!this.isIndexingEnabled() || this.index === null) { return; }

    const folders = vscode.workspace.workspaceFolders ?? [];
    const filesToReindex = new Set<string>();

    // Path 1: naming-convention candidates.
    const candidates = resolveClassCandidates(doc.uri.fsPath, folders);
    logDebug('Resolved class candidates for SS template save.', {
      templatePath: doc.uri.fsPath,
      candidateCount: candidates.length,
    });
    for (const fqcn of candidates) {
      const classInfo = this.index.byFqcn.get(fqcn);
      if (classInfo?.filePath) {
        filesToReindex.add(classInfo.filePath);
        continue;
      }
      // Fall back to short name lookup when the FQCN isn't a perfect match.
      const shortName = fqcn.split('\\').pop() ?? fqcn;
      const byShort = this.index.byShortName.get(shortName);
      if (byShort) {
        for (const cls of byShort) { filesToReindex.add(cls.filePath); }
      }
    }

    // Path 2: used-by directive.
    const usedByRaw = parseUsedByDirective(doc.getText());
    const usedByResolved = resolveUsedByPaths(usedByRaw, doc.uri.fsPath, folders);
    logDebug('Resolved used-by directive paths for SS template save.', {
      templatePath: doc.uri.fsPath,
      directiveCount: usedByRaw.length,
      resolvedCount: usedByResolved.length,
    });
    for (const p of usedByResolved) {
      if (p.endsWith('.php')) { filesToReindex.add(p); }
    }

    for (const filePath of filesToReindex) {
      try {
        await updateIndexForFile(this.index, filePath);
      } catch (error) {
        logWarn('Failed to reindex PHP file related to SS template.', { filePath });
        logError('Related PHP reindex failed with error.', error, {
          templatePath: doc.uri.fsPath,
          filePath,
        });
      }
    }

    if (filesToReindex.size > 0) {
      logDebug('Reindexed related PHP files after SS template save.', {
        templatePath: doc.uri.fsPath,
        fileCount: filesToReindex.size,
      });
    } else {
      logDebug('No related PHP files found to reindex after SS template save.', {
        templatePath: doc.uri.fsPath,
      });
    }
  }

  private isIndexingEnabled(): boolean {
    const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
    return config.get<boolean | null>('enabled', null) === true;
  }

  private getConfig(): IndexOptions {
    const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
    return {
      includeVendor: config.get<boolean>('includeVendor', false),
      exclude: config.get<string[]>('exclude', [
        '**/node_modules/**',
        '**/cache/**',
        '**/.git/**',
      ]),
      includeFolders: config.get<string[]>('includeFolders', []),
    };
  }

  /**
   * Drop all in-memory index state immediately when indexing is disabled.
   */
  private invalidateIndex(): void {
    this.cancellationSource?.cancel();
    this.cancellationSource = null;
    this.index = null;
    logInfo('Indexer state invalidated.');

    for (const timer of this.ssReindexTimers.values()) {
      clearTimeout(timer);
    }
    this.ssReindexTimers.clear();
  }

  // ─── User prompt ────────────────────────────────────────────────────────────

  private async promptEnableIndexing(): Promise<void> {
    // Mark as prompted so we never ask again regardless of the answer.
    await this.context.globalState.update(PROMPT_ASKED_KEY, true);

    const answer = await vscode.window.showInformationMessage(
      'SilverStripe project detected. Enable PHP project indexing for Go-to-Definition support in templates?',
      'Enable',
      'No thanks'
    );

    const enable = answer === 'Enable';
    logInfo('User responded to indexing prompt.', { enable });
    await vscode.workspace
      .getConfiguration(CONFIG_SECTION)
      .update('enabled', enable, vscode.ConfigurationTarget.Workspace);

    if (enable) {
      await this.startIndexing();
    }
  }

  // ─── Index build ─────────────────────────────────────────────────────────────

  /**
   * Try to load a cached index from disk; if none exists or it is stale, start
   * a fresh index build in the background.
   */
  private async startIndexingWithCachedFallback(): Promise<void> {
    const cached = await this.loadCachedIndex();
    if (cached) {
      this.index = cached;
      logDebug('Using cached PHP index while refresh runs in background.', {
        classCount: cached.byFqcn.size,
      });
    } else {
      logDebug('No cached index available; full index build required.', {
        cachePath: this.cachePath,
      });
    }
    // Always kick off a background refresh to pick up changes since last session.
    await this.startIndexing(/* silent */ true);
  }

  /**
   * Start a full index build. Shows a VS Code progress notification unless
   * `silent` is `true`.
   */
  async startIndexing(silent = false): Promise<void> {
    // Cancel any in-flight index operation.
    this.cancellationSource?.cancel();
    this.cancellationSource = new vscode.CancellationTokenSource();
    const token = this.cancellationSource.token;

    const options = this.getConfig();
    logInfo('Starting full PHP indexing.', {
      silent,
      includeVendor: options.includeVendor,
      includeFolders: options.includeFolders.length,
      excludePatterns: options.exclude.length,
    });

    const doIndex = async (
      progress?: vscode.Progress<{ message?: string; increment?: number }>
    ) => {
      let lastDone = 0;
      const onProgress = (done: number, total: number) => {
        if (!progress || total === 0) {
          return;
        }
        const increment = ((done - lastDone) / total) * 100;
        lastDone = done;
        progress.report({
          message: `${done}/${total} files`,
          increment,
        });
      };

      const newIndex = await buildIndex(
        options,
        onProgress,
        token
      );

      if (!token.isCancellationRequested) {
        this.index = newIndex;
        await this.saveIndexToCache(newIndex);
        logDebug('Applied rebuilt PHP index to in-memory state.', {
          classCount: newIndex.byFqcn.size,
        });
      } else {
        logDebug('Discarded rebuilt PHP index because request was cancelled.');
      }
    };

    if (silent) {
      try {
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Window,
            title: 'SilverStripe: Indexing PHP',
            cancellable: false,
          },
          async (progress) => {
            await doIndex(progress);
          }
        );
      } catch (error) {
        logError('Silent PHP indexing failed.', error);
        throw error;
      }
    } else {
      try {
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'SilverStripe: Indexing PHP project',
            cancellable: true,
          },
          async (progress, progressToken) => {
            progressToken.onCancellationRequested(() => {
              this.cancellationSource?.cancel();
              logInfo('User cancelled PHP indexing.');
            });
            await doIndex(progress);
          }
        );
      } catch (error) {
        logError('Interactive PHP indexing failed.', error);
        void vscode.window.showErrorMessage(
          'SilverStripe indexing failed. Check the Output panel for details.'
        );
        throw error;
      }
    }

    logInfo('PHP indexing completed.');
  }

  // ─── Cache persistence ────────────────────────────────────────────────────────

  private get cachePath(): string {
    return path.join(this.context.globalStorageUri.fsPath, CACHE_FILENAME);
  }

  private async saveIndexToCache(index: PhpIndex): Promise<void> {
    try {
      await fs.promises.mkdir(this.context.globalStorageUri.fsPath, { recursive: true });
      await fs.promises.writeFile(this.cachePath, serialiseIndex(index), 'utf-8');
    } catch {
      // Cache write failure is non-fatal.
      logWarn('Failed to persist PHP index cache.', { cachePath: this.cachePath });
    }
  }

  private async loadCachedIndex(): Promise<PhpIndex | null> {
    try {
      const json = await fs.promises.readFile(this.cachePath, 'utf-8');
      const index = deserialiseIndex(json);
      // Consider the cache valid if it has at least one entry.
      const loaded = index.byFqcn.size > 0 ? index : null;
      if (loaded) {
        logInfo('Loaded PHP index cache from disk.', {
          classCount: loaded.byFqcn.size,
          cachePath: this.cachePath,
        });
      }
      return loaded;
    } catch {
      logDebug('No usable PHP index cache found.', { cachePath: this.cachePath });
      return null;
    }
  }
}

// ─── SilverStripe project detection ──────────────────────────────────────────

/**
 * Return `true` if any workspace folder contains a `composer.json` that lists
 * a SilverStripe dependency (e.g. `silverstripe/framework`, `silverstripe/cms`).
 */
function isSilverStripeProject(): boolean {
  const folders = vscode.workspace.workspaceFolders ?? [];
  for (const folder of folders) {
    const composerPath = path.join(folder.uri.fsPath, 'composer.json');
    try {
      const raw = fs.readFileSync(composerPath, 'utf-8');
      const composer = JSON.parse(raw) as {
        require?: Record<string, string>;
        // eslint-disable-next-line @typescript-eslint/naming-convention
        'require-dev'?: Record<string, string>;
      };
      const allDeps = {
        ...composer.require,
        ...(composer['require-dev'] ?? {}),
      };
      if (Object.keys(allDeps).some((dep) => dep.startsWith('silverstripe/'))) {
        return true;
      }
    } catch {
      // composer.json missing or invalid — not a SilverStripe project.
      logDebug('Skipping workspace folder during SilverStripe detection.', {
        folder: folder.uri.fsPath,
      });
    }
  }
  return false;
}
