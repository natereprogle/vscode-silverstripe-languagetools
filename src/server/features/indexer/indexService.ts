/**
 * indexService.ts
 *
 * Lifecycle wrapper around the pure
 * {@link buildIndex} / {@link updateIndexForFile} parsing helpers.
 *
 * The PHP indexer is the most stateful part of the server.  We need:
 *
 *   • a single in-memory {@link PhpIndex} accessible from
 *     `onDefinition` and the SS-template-save reindex flow;
 *   • durable JSON persistence so the next session can warm up without
 *     rescanning thousands of files;
 *   • debounce + coalescing so rapid `.php` and `.ss` saves don't thrash
 *     the disk;
 *   • cancellation hooks so configuration changes that disable indexing
 *     can drop everything immediately.
 *
 * This module is the single owner of all of the above.  The cache file
 * lives at `<initializationOptions.storagePath>/phpIndex.json`; the
 * storage path is provided by the VS Code client through
 * `context.globalStorageUri.fsPath`.  When the path is null (e.g. unit
 * tests), persistence is silently skipped — the in-memory index still
 * works fine.
 *
 * The service is initialised in `initialization.ts` and exposed to
 * handlers via `getIndexService()`.
 */

import * as fs from 'fs';
import * as path from 'path';

import {
  buildIndex,
  updateIndexForFile,
  serialiseIndex,
  deserialiseIndex,
  type PhpIndex,
} from './phpIndexer';
import {
  parseUsedByDirective,
  resolveClassCandidates,
  resolveUsedByPaths,
} from './ssClassResolver';
import { logDebug, logError, logInfo, logWarn } from '../../logger';
import { getWorkspaceFolders } from '../../workspace';
import type { SilverStripeSettings } from '../../settings';

const CACHE_FILENAME = 'phpIndex.json';

export class IndexService {
  private index: PhpIndex | null = null;
  private inflight: Promise<void> | null = null;
  private cancelled = false;
  private ssReindexTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private settings: SilverStripeSettings | null = null;

  constructor(private storagePath: string | null) {}

  setStoragePath(p: string | null): void {
    this.storagePath = p;
  }

  setSettings(settings: SilverStripeSettings): void {
    this.settings = settings;
  }

  getIndex(): PhpIndex | null {
    return this.index;
  }

  isEnabled(): boolean {
    return this.settings?.index.enabled === true;
  }

  /**
   * Start an indexing pass (or no-op when indexing is disabled).
   *
   * @param force - When true, ignore any cached index on disk and rebuild.
   * @returns Statistics about the resulting index.
   */
  async start(force: boolean): Promise<{ classCount: number; durationMs: number }> {
    if (!this.isEnabled()) {
      logDebug('Index start skipped: indexing disabled.');
      return { classCount: 0, durationMs: 0 };
    }

    if (this.inflight) {
      await this.inflight;
      return { classCount: this.index?.byFqcn.size ?? 0, durationMs: 0 };
    }

    if (!force) {
      const cached = await this.loadCache();
      if (cached) {
        this.index = cached;
        logInfo('PHP index loaded from cache.', { classCount: cached.byFqcn.size });
      }
    }

    const t0 = Date.now();
    this.cancelled = false;
    this.inflight = this.runBuild();
    try {
      await this.inflight;
    } finally {
      this.inflight = null;
    }
    const durationMs = Date.now() - t0;
    return { classCount: this.index?.byFqcn.size ?? 0, durationMs };
  }

  cancel(): void {
    this.cancelled = true;
  }

  invalidate(): void {
    this.cancel();
    this.index = null;
    for (const timer of this.ssReindexTimers.values()) {
      clearTimeout(timer);
    }
    this.ssReindexTimers.clear();
  }

  /** Incremental update for a PHP file save. */
  async updatePhpFile(fsPath: string): Promise<void> {
    if (!this.isEnabled() || this.index === null) {
      return;
    }
    try {
      await updateIndexForFile(this.index, fsPath);
      logDebug('Incremental PHP index update completed.', { filePath: fsPath });
    } catch (error) {
      logWarn('Incremental PHP index update failed.', { filePath: fsPath });
      logError('Incremental update error.', error, { filePath: fsPath });
    }
  }

  /**
   * Schedule a debounced reindex of PHP files related to a saved `.ss`
   * template.  Coalesces multiple rapid saves into one pass.
   */
  scheduleSsRelatedReindex(fsPath: string, getText: () => string): void {
    if (!this.isEnabled() || this.index === null) {
      return;
    }
    const previous = this.ssReindexTimers.get(fsPath);
    if (previous !== undefined) {
      clearTimeout(previous);
    }
    const timer = setTimeout(() => {
      this.ssReindexTimers.delete(fsPath);
      void this.reindexRelatedPhpFiles(fsPath, getText());
    }, 2000);
    this.ssReindexTimers.set(fsPath, timer);
  }

  /* ── internals ─────────────────────────────────────────────────────────── */

  private async runBuild(): Promise<void> {
    if (!this.settings) {
      return;
    }
    const folders = getWorkspaceFolders();
    if (folders.length === 0) {
      logDebug('No workspace folders; skipping PHP index build.');
      this.index = { byFqcn: new Map(), byShortName: new Map() };
      return;
    }
    const options = this.settings.index;
    logInfo('Starting PHP index build.', {
      workspaceCount: folders.length,
      includeVendor: options.includeVendor,
      includeFolderCount: options.includeFolders.length,
    });

    try {
      const index = await buildIndex(
        {
          workspaceFolders: folders,
          includeVendor: options.includeVendor,
          exclude: options.exclude,
          includeFolders: options.includeFolders,
          isCancelled: () => this.cancelled,
        },
        (done, total) => {
          if (done === total) {
            logInfo('PHP index build complete.', { totalFiles: total });
          }
        }
      );
      if (this.cancelled) {
        logInfo('PHP index build cancelled before completion.');
        return;
      }
      this.index = index;
      await this.saveCache();
    } catch (error) {
      logError('PHP index build failed.', error);
    }
  }

  private async reindexRelatedPhpFiles(
    templatePath: string,
    templateText: string
  ): Promise<void> {
    if (!this.isEnabled() || this.index === null) {
      return;
    }

    const folders = getWorkspaceFolders();
    const filesToReindex = new Set<string>();

    const candidates = resolveClassCandidates(templatePath, folders);
    for (const fqcn of candidates) {
      const info = this.index.byFqcn.get(fqcn);
      if (info?.filePath) {
        filesToReindex.add(info.filePath);
        continue;
      }
      const short = fqcn.split('\\').pop() ?? fqcn;
      const byShort = this.index.byShortName.get(short);
      if (byShort) {
        for (const c of byShort) {
          filesToReindex.add(c.filePath);
        }
      }
    }

    const usedByRaw = parseUsedByDirective(templateText);
    const usedByResolved = resolveUsedByPaths(usedByRaw, templatePath, folders);
    for (const p of usedByResolved) {
      if (p.endsWith('.php')) {
        filesToReindex.add(p);
      }
    }

    for (const fp of filesToReindex) {
      await this.updatePhpFile(fp);
    }
  }

  private get cachePath(): string | null {
    return this.storagePath ? path.join(this.storagePath, CACHE_FILENAME) : null;
  }

  private async saveCache(): Promise<void> {
    if (!this.cachePath || !this.index) {
      return;
    }
    try {
      await fs.promises.mkdir(path.dirname(this.cachePath), { recursive: true });
      await fs.promises.writeFile(this.cachePath, serialiseIndex(this.index), 'utf-8');
      logDebug('Saved PHP index cache.', { cachePath: this.cachePath });
    } catch (error) {
      logWarn('Failed to persist PHP index cache.', { cachePath: this.cachePath });
      logError('Cache save error.', error);
    }
  }

  private async loadCache(): Promise<PhpIndex | null> {
    if (!this.cachePath) {
      return null;
    }
    try {
      const json = await fs.promises.readFile(this.cachePath, 'utf-8');
      const idx = deserialiseIndex(json);
      return idx.byFqcn.size > 0 ? idx : null;
    } catch {
      return null;
    }
  }
}

/** Module-level singleton wired by `initialization.ts`. */
let service: IndexService | null = null;

export function setIndexService(s: IndexService): void {
  service = s;
}

export function getIndexService(): IndexService {
  if (!service) {
    throw new Error('Index service not initialised yet.');
  }
  return service;
}
