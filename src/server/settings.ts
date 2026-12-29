/**
 * settings.ts
 *
 * Works out the settings that apply to a file.  From lowest to highest
 * precedence: the defaults, the editor's `silverstripe.*` settings, and the
 * project's `ssconfig.json`.  A value that isn't valid is skipped, leaving the
 * one below it.
 *
 * `ssconfig.json` only sets what a project should agree on: diagnostics,
 * formatting, and where new includes go.  How the editor behaves while typing, and what is indexed, are up
 * to each person.
 *
 * The editor's settings are cached until they change.  The names and defaults
 * mirror `package.json` and `schemas/ssconfig.schema.json`.
 */

import type { Connection } from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';

import type { ProjectConfig } from './projectConfig';

const WRAP_ATTRIBUTES = [
  'auto',
  'force',
  'force-aligned',
  'force-expand-multiline',
  'aligned-multiple',
  'preserve',
  'preserve-aligned',
] as const;

export interface FormatSettings {
  /** When `null`, fall back to editor indent options (sent on the format request). */
  indentSize: number | null;
  /** When `null`, fall back to editor insertSpaces. */
  useTabs: boolean | null;
  controlBlocksOnOwnLine: boolean;
  wrapAttributes: (typeof WRAP_ATTRIBUTES)[number];
  maxLineLength: number;
  endWithNewline: boolean;
  preserveNewlines: boolean;
}

export interface IndexerSettings {
  /** Null until the user has answered the client's prompt. */
  enabled: boolean | null;
  includeVendor: boolean;
  exclude: string[];
  includeFolders: string[];
  /** Language shown for translations, and the only one read from packages. */
  locale: string;
}

const ASK_FOR_DIRECTORY = ['whenSeveral', 'always', 'never'] as const;
const NAMING = ['asTyped', 'PascalCase', 'camelCase', 'snake_case'] as const;
const NAME_SEPARATORS = ['/', '\\'] as const;
const PASS_ARGUMENTS = ['needed', 'all'] as const;
const OPEN_AFTER = ['beside', 'active', 'no'] as const;

export interface ExtractIncludeSettings {
  enabled: boolean;
  /** Where new includes go, with `${templateRoot}` and similar placeholders. */
  directories: string[];
  askForDirectory: (typeof ASK_FOR_DIRECTORY)[number];
  naming: (typeof NAMING)[number];
  /** Must contain `${name}`. */
  namePattern: string;
  nameSeparator: (typeof NAME_SEPARATORS)[number];
  passArguments: (typeof PASS_ARGUMENTS)[number];
  documentArguments: boolean;
  /** Put at the top of every new include. */
  header: string;
  openAfter: (typeof OPEN_AFTER)[number];
}

const LEVELS = ['off', 'hint', 'information', 'warning', 'error'] as const;
export type DiagnosticLevel = (typeof LEVELS)[number];

/** Rule setting name → level.  A rule left out uses its own default. */
export type DiagnosticLevels = Partial<Record<string, DiagnosticLevel>>;

const AUTO_CLOSE_MODES = ['enabled', 'disabled', 'inherit'] as const;
type AutoCloseMode = (typeof AUTO_CLOSE_MODES)[number];

export interface SilverStripeSettings {
  diagnostics: DiagnosticLevels;
  format: FormatSettings;
  autoClose: { htmlTags: AutoCloseMode; silverstripeTags: AutoCloseMode };
  autoRename: { htmlTags: boolean };
  extractInclude: ExtractIncludeSettings;
  inlayHints: { loops: boolean; conditions: boolean; variables: boolean };
  codeLens: { templates: boolean; php: boolean };
  index: IndexerSettings;
}

interface EditorSettings {
  own: SilverStripeSettings;
  /** VS Code's `html.autoClosingTags`, which `inherit` refers to. */
  htmlAutoClose: boolean;
}

export const DEFAULTS: SilverStripeSettings = {
  diagnostics: {},
  format: {
    indentSize: null,
    useTabs: null,
    controlBlocksOnOwnLine: true,
    wrapAttributes: 'auto',
    maxLineLength: 0,
    endWithNewline: true,
    preserveNewlines: true,
  },
  autoClose: { htmlTags: 'inherit', silverstripeTags: 'inherit' },
  autoRename: { htmlTags: true },
  extractInclude: {
    enabled: true,
    directories: ['${templateRoot}/${namespace}/Includes'],
    askForDirectory: 'whenSeveral',
    naming: 'asTyped',
    namePattern: '${name}',
    nameSeparator: '/',
    passArguments: 'needed',
    documentArguments: false,
    header: '',
    openAfter: 'beside',
  },
  inlayHints: { loops: true, conditions: true, variables: false },
  codeLens: { templates: true, php: true },
  index: {
    enabled: null,
    includeVendor: false,
    exclude: ['**/node_modules/**', '**/cache/**', '**/.git/**'],
    includeFolders: [],
    locale: 'en',
  },
};

export class SettingsService {
  private readonly cache = new Map<string, Promise<EditorSettings>>();
  /** Capability bits resolved from initialize params. */
  hasConfigurationCapability = false;

  constructor(
    private readonly connection: Connection,
    private readonly projectConfig: ProjectConfig
  ) {}

  /** Drop the editor's cached settings — called from didChangeConfiguration. */
  invalidate(): void {
    this.cache.clear();
  }

  /** Settings for one document, or for the whole workspace without a URI. */
  async getSettings(uri?: string): Promise<SilverStripeSettings> {
    const { own } = await this.editorSettings(uri);
    if (!uri) {
      return own;
    }
    const { diagnostics, format, extractInclude } = asObject(
      this.projectConfig.forFile(URI.parse(uri).fsPath)
    );
    return applySettings(own, { diagnostics, format, extractInclude });
  }

  /** Which tags to close, with every `inherit` resolved. */
  async getAutoClose(uri: string): Promise<{ html: boolean; silverstripe: boolean }> {
    const {
      own: { autoClose },
      htmlAutoClose,
    } = await this.editorSettings(uri);
    const html = resolveMode(autoClose.htmlTags, htmlAutoClose);
    return { html, silverstripe: resolveMode(autoClose.silverstripeTags, html) };
  }

  /** Concurrent callers share one request. */
  private async editorSettings(scopeUri?: string): Promise<EditorSettings> {
    const fallback = { own: DEFAULTS, htmlAutoClose: true };
    if (!this.hasConfigurationCapability) {
      // This editor has no way to turn indexing on.
      return { ...fallback, own: { ...DEFAULTS, index: { ...DEFAULTS.index, enabled: true } } };
    }
    const key = scopeUri ?? '';
    let settings = this.cache.get(key);
    if (!settings) {
      settings = this.fetch(scopeUri);
      this.cache.set(key, settings);
    }
    try {
      return await settings;
    } catch {
      this.cache.delete(key);
      return fallback;
    }
  }

  private async fetch(scopeUri?: string): Promise<EditorSettings> {
    const [own, htmlAutoClose] = await this.connection.workspace.getConfiguration([
      { scopeUri, section: 'silverstripe' },
      { scopeUri, section: 'html.autoClosingTags' },
    ]);
    return { own: applySettings(DEFAULTS, own), htmlAutoClose: htmlAutoClose !== false };
  }
}

function resolveMode(mode: AutoCloseMode, inherited: boolean): boolean {
  return mode === 'inherit' ? inherited : mode === 'enabled';
}

/** `base` with every valid value in `raw` put over it. */
export function applySettings(base: SilverStripeSettings, raw: unknown): SilverStripeSettings {
  const { diagnostics, format, autoClose, autoRename, extractInclude, inlayHints, codeLens, index } =
    asObject(raw);

  const levels = Object.entries(asObject(diagnostics)).filter(([, level]) => oneOf(LEVELS)(level));
  return {
    diagnostics: { ...base.diagnostics, ...(Object.fromEntries(levels) as DiagnosticLevels) },
    format: applyValid(base.format, format, {
      indentSize: (v) => v === null || isCount(v),
      useTabs: (v) => v === null || isBoolean(v),
      controlBlocksOnOwnLine: isBoolean,
      wrapAttributes: oneOf(WRAP_ATTRIBUTES),
      maxLineLength: isCount,
      endWithNewline: isBoolean,
      preserveNewlines: isBoolean,
    }),
    autoClose: applyValid(base.autoClose, autoClose, {
      htmlTags: oneOf(AUTO_CLOSE_MODES),
      silverstripeTags: oneOf(AUTO_CLOSE_MODES),
    }),
    autoRename: applyValid(base.autoRename, autoRename, { htmlTags: isBoolean }),
    extractInclude: applyValid(base.extractInclude, extractInclude, {
      enabled: isBoolean,
      directories: (v) => isStringArray(v) && (v as string[]).length > 0,
      askForDirectory: oneOf(ASK_FOR_DIRECTORY),
      naming: oneOf(NAMING),
      namePattern: (v) => isString(v) && (v as string).includes('${name}'),
      nameSeparator: oneOf(NAME_SEPARATORS),
      passArguments: oneOf(PASS_ARGUMENTS),
      documentArguments: isBoolean,
      header: isString,
      openAfter: oneOf(OPEN_AFTER),
    }),
    inlayHints: applyValid(base.inlayHints, inlayHints, {
      loops: isBoolean,
      conditions: isBoolean,
      variables: isBoolean,
    }),
    codeLens: applyValid(base.codeLens, codeLens, { templates: isBoolean, php: isBoolean }),
    index: applyValid(base.index, index, {
      enabled: (v) => v === null || isBoolean(v),
      includeVendor: isBoolean,
      exclude: isStringArray,
      includeFolders: isStringArray,
      locale: (v) => isString(v) && /^[\w-]+$/.test(v as string),
    }),
  };
}

type Check = (value: unknown) => boolean;

function applyValid<T extends object>(base: T, raw: unknown, checks: Record<keyof T, Check>): T {
  const given = asObject(raw);
  const values = Object.entries<Check>(checks)
    .filter(([name, isValid]) => isValid(given[name]))
    .map(([name]) => [name, given[name]]);
  return { ...base, ...Object.fromEntries(values) };
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

const isBoolean: Check = (value) => typeof value === 'boolean';
const isString: Check = (value) => typeof value === 'string';
const isCount: Check = (value) => typeof value === 'number' && value >= 0;
const isStringArray: Check = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string');
const oneOf =
  (allowed: readonly unknown[]): Check =>
  (value) =>
    allowed.includes(value);
