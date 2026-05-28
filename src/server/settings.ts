/**
 * settings.ts
 *
 * Caches `silverstripe.*` settings retrieved from the client via the
 * standard `workspace/configuration` request.  Per-document resolution
 * happens lazily; the cache is invalidated on
 * `workspace/didChangeConfiguration`.
 *
 * The settings shape mirrors what's published in `package.json`.
 */

import type { Connection } from 'vscode-languageserver/node';

export interface FormatSettings {
  /** When `null`, fall back to editor indent options (sent on the format request). */
  indentSize: number | null;
  /** When `null`, fall back to editor insertSpaces. */
  useTabs: boolean | null;
  controlBlocksOnOwnLine: boolean;
  wrapAttributes:
    | 'auto'
    | 'force'
    | 'force-aligned'
    | 'force-expand-multiline'
    | 'aligned-multiple'
    | 'preserve'
    | 'preserve-aligned';
  maxLineLength: number;
  endWithNewline: boolean;
  preserveNewlines: boolean;
}

export type AutoCloseMode = 'enabled' | 'disabled' | 'inherit';

export interface AutoCloseConfig {
  htmlTags: AutoCloseMode;
  silverstripeTags: AutoCloseMode;
}

export interface IndexerSettings {
  enabled: boolean | null;
  includeVendor: boolean;
  exclude: string[];
  includeFolders: string[];
}

export interface SilverStripeSettings {
  format: FormatSettings;
  autoClose: AutoCloseConfig;
  index: IndexerSettings;
}

const DEFAULTS: SilverStripeSettings = {
  format: {
    indentSize: null,
    useTabs: null,
    controlBlocksOnOwnLine: true,
    wrapAttributes: 'auto',
    maxLineLength: 0,
    endWithNewline: true,
    preserveNewlines: true,
  },
  autoClose: {
    htmlTags: 'inherit',
    silverstripeTags: 'inherit',
  },
  index: {
    enabled: null,
    includeVendor: false,
    exclude: ['**/node_modules/**', '**/cache/**', '**/.git/**'],
    includeFolders: [],
  },
};

interface CacheEntry {
  promise: Promise<SilverStripeSettings>;
}

export class SettingsService {
  private cache = new Map<string, CacheEntry>();
  /** Capability bits resolved from initialize params. */
  hasConfigurationCapability = false;

  constructor(private readonly connection: Connection) {}

  /** Drop cached settings — called from didChangeConfiguration. */
  invalidate(): void {
    this.cache.clear();
  }

  /**
   * Fetch the settings for the given scope URI (`undefined` means the
   * "global" scope).  Multiple concurrent callers share the same in-flight
   * request.
   */
  async getSettings(scopeUri?: string): Promise<SilverStripeSettings> {
    if (!this.hasConfigurationCapability) {
      return DEFAULTS;
    }
    const key = scopeUri ?? '<<global>>';
    const cached = this.cache.get(key);
    if (cached) {
      return cached.promise;
    }
    const promise = this.fetch(scopeUri);
    this.cache.set(key, { promise });
    try {
      return await promise;
    } catch {
      this.cache.delete(key);
      return DEFAULTS;
    }
  }

  private async fetch(scopeUri?: string): Promise<SilverStripeSettings> {
    const sections = ['silverstripe', 'html'];
    const items = sections.map((section) =>
      scopeUri ? { scopeUri, section } : { section }
    );
    const result = (await this.connection.workspace.getConfiguration(items)) as Array<
      Record<string, unknown> | undefined
    >;

    const ss = (result[0] ?? {}) as Record<string, unknown>;
    const htmlSection = (result[1] ?? {}) as Record<string, unknown>;
    const merged = mergeWithDefaults(ss);
    // Surface VS Code's `html.autoClosingTags` via a side-channel so
    // resolveAutoCloseSettings() can honour `inherit`.
    (merged as SilverStripeSettings & { _htmlAutoClose?: boolean })._htmlAutoClose =
      (htmlSection.autoClosingTags as boolean | undefined) ?? true;
    return merged;
  }
}

function mergeWithDefaults(raw: Record<string, unknown>): SilverStripeSettings {
  const format = (raw.format ?? {}) as Record<string, unknown>;
  const autoClose = (raw.autoClose ?? {}) as Record<string, unknown>;
  const index = (raw.index ?? {}) as Record<string, unknown>;

  return {
    format: {
      indentSize: pickNullableNumber(format.indentSize, DEFAULTS.format.indentSize),
      useTabs: pickNullableBoolean(format.useTabs, DEFAULTS.format.useTabs),
      controlBlocksOnOwnLine: pickBoolean(
        format.controlBlocksOnOwnLine,
        DEFAULTS.format.controlBlocksOnOwnLine
      ),
      wrapAttributes:
        (format.wrapAttributes as FormatSettings['wrapAttributes']) ??
        DEFAULTS.format.wrapAttributes,
      maxLineLength: pickNumber(format.maxLineLength, DEFAULTS.format.maxLineLength),
      endWithNewline: pickBoolean(format.endWithNewline, DEFAULTS.format.endWithNewline),
      preserveNewlines: pickBoolean(format.preserveNewlines, DEFAULTS.format.preserveNewlines),
    },
    autoClose: {
      htmlTags: (autoClose.htmlTags as AutoCloseMode) ?? DEFAULTS.autoClose.htmlTags,
      silverstripeTags:
        (autoClose.silverstripeTags as AutoCloseMode) ?? DEFAULTS.autoClose.silverstripeTags,
    },
    index: {
      enabled: pickNullableBoolean(index.enabled, DEFAULTS.index.enabled),
      includeVendor: pickBoolean(index.includeVendor, DEFAULTS.index.includeVendor),
      exclude: Array.isArray(index.exclude)
        ? (index.exclude as string[])
        : DEFAULTS.index.exclude,
      includeFolders: Array.isArray(index.includeFolders)
        ? (index.includeFolders as string[])
        : DEFAULTS.index.includeFolders,
    },
  };
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function pickNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' ? value : fallback;
}

function pickNullableBoolean(value: unknown, fallback: boolean | null): boolean | null {
  if (value === null) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  return fallback;
}

function pickNullableNumber(value: unknown, fallback: number | null): number | null {
  if (value === null) {
    return null;
  }
  if (typeof value === 'number') {
    return value;
  }
  return fallback;
}

/**
 * Resolve user-facing `enabled/disabled/inherit` strings into concrete
 * booleans.  `htmlTags` inherits VS Code's `html.autoClosingTags`;
 * `silverstripeTags` inherits the resolved `htmlTags` value.
 */
export function resolveAutoCloseSettings(
  settings: SilverStripeSettings
): { html: boolean; silverstripe: boolean } {
  const htmlAutoClose =
    (settings as SilverStripeSettings & { _htmlAutoClose?: boolean })._htmlAutoClose ?? true;
  const html = resolve(settings.autoClose.htmlTags, htmlAutoClose);
  const silverstripe = resolve(settings.autoClose.silverstripeTags, html);
  return { html, silverstripe };
}

function resolve(mode: AutoCloseMode, parent: boolean): boolean {
  switch (mode) {
    case 'enabled':
      return true;
    case 'disabled':
      return false;
    case 'inherit':
      return parent;
  }
}
