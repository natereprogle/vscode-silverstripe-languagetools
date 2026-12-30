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

/** Values js-beautify accepts for wrapping attributes. */
const WRAP_ATTRIBUTES = [
  'auto',
  'force',
  'force-aligned',
  'force-expand-multiline',
  'aligned-multiple',
  'preserve',
  'preserve-aligned',
] as const;

/** How templates are formatted. */
export interface FormatSettings {
  /** When `null`, fall back to editor indent options (sent on the format request). */
  indentSize: number | null;
  /** When `null`, fall back to editor insertSpaces. */
  useTabs: boolean | null;
  controlBlocksOnOwnLine: boolean;
  wrapAttributes: (typeof WRAP_ATTRIBUTES)[number];
  /** 0 for no limit. */
  maxLineLength: number;
  endWithNewline: boolean;
  preserveNewlines: boolean;
}

/** What is indexed. */
export interface IndexerSettings {
  /** Null until the user has answered the client's prompt. */
  enabled: boolean | null;
  /** Index all PHP in `vendor/` up front, instead of each class when it is needed. */
  includeVendor: boolean;
  /** Glob patterns of what to leave out. */
  exclude: string[];
  /** When not empty, PHP is only indexed in these folders. */
  includeFolders: string[];
  /** Language shown for translations, and the only one read from packages. */
  locale: string;
}

/** The values each setting below may have. */
const ASK_FOR_DIRECTORY = ['whenSeveral', 'always', 'never'] as const;
const NAMING = ['asTyped', 'PascalCase', 'camelCase', 'snake_case'] as const;
const NAME_SEPARATORS = ['/', '\\'] as const;
const PASS_ARGUMENTS = ['needed', 'all'] as const;
const OPEN_AFTER = ['beside', 'active', 'no'] as const;

/** How new includes are named and written, and where they go. */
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
  /** Describe the arguments with `@var` at the top of the include. */
  documentArguments: boolean;
  /** Put at the top of every new include. */
  header: string;
  openAfter: (typeof OPEN_AFTER)[number];
}

/** How a rule's problems are shown, from not at all to as an error. */
const LEVELS = ['off', 'hint', 'information', 'warning', 'error'] as const;
export type DiagnosticLevel = (typeof LEVELS)[number];

/** Rule setting name → level.  A rule left out uses its own default. */
export type DiagnosticLevels = Partial<Record<string, DiagnosticLevel>>;

/** `inherit` follows VS Code's own setting for HTML, or ours for HTML tags. */
const AUTO_CLOSE_MODES = ['enabled', 'disabled', 'inherit'] as const;
type AutoCloseMode = (typeof AUTO_CLOSE_MODES)[number];

/** All settings, as the features receive them. */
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

/** What is read from the editor for one scope, before `ssconfig.json` is applied. */
interface EditorSettings {
  own: SilverStripeSettings;
  /** VS Code's `html.autoClosingTags`, which `inherit` refers to. */
  htmlAutoClose: boolean;
}

/** Used for every setting that is not given or not valid. */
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

/** The one place to read settings from.  Ask when they are needed and keep no copy. */
export class SettingsService {
  /**
   * Settings by document URI, with an empty key for the workspace. Holds promises, so
   * that a request in progress is shared.
   */
  private readonly cache = new Map<string, Promise<EditorSettings>>();
  /** Capability bits resolved from initialize params. */
  hasConfigurationCapability = false;

  /**
   * Nothing is read until settings are asked for.
   *
   * @param {Connection} connection - The connection to ask the editor with.
   * @param {ProjectConfig} projectConfig - Where the project's own settings come from.
   */
  constructor(
    private readonly connection: Connection,
    private readonly projectConfig: ProjectConfig
  ) {}

  /**
   * Drop the editor's cached settings — called from didChangeConfiguration.
   *
   * @returns {void} Nothing.
   */
  invalidate(): void {
    this.cache.clear();
  }

  /**
   * Settings for one document, or for the whole workspace without a URI.
   *
   * @param {string} uri - The document, or undefined for the workspace.
   * @returns {Promise<SilverStripeSettings>} The settings that apply.
   */
  async getSettings(uri?: string): Promise<SilverStripeSettings> {
    const { own } = await this.editorSettings(uri);
    if (!uri) {
      return own;
    }
    // Only these can be set for a whole project. Others in the file are ignored.
    const { diagnostics, format, extractInclude } = asObject(
      this.projectConfig.forFile(URI.parse(uri).fsPath)
    );
    return applySettings(own, { diagnostics, format, extractInclude });
  }

  /**
   * Which tags to close, with every `inherit` resolved.
   *
   * @param {string} uri - The document.
   * @returns {Promise<{ html: boolean; silverstripe: boolean }>} Whether to close each
   *   kind of tag.
   */
  async getAutoClose(uri: string): Promise<{ html: boolean; silverstripe: boolean }> {
    const {
      own: { autoClose },
      htmlAutoClose,
    } = await this.editorSettings(uri);
    // HTML tags follow the editor, and SilverStripe tags follow the HTML tags.
    const html = resolveMode(autoClose.htmlTags, htmlAutoClose);
    return { html, silverstripe: resolveMode(autoClose.silverstripeTags, html) };
  }

  /**
   * Concurrent callers share one request.
   *
   * @param {string} scopeUri - The document, or undefined for the workspace.
   * @returns {Promise<EditorSettings>} The settings, or the defaults when the editor
   *   can't be asked.
   */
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
      // Don't remember the failure, so that the next request tries again.
      this.cache.delete(key);
      return fallback;
    }
  }

  /**
   * Asks the editor for its settings.
   *
   * @param {string} scopeUri - The document, or undefined for the workspace.
   * @returns {Promise<EditorSettings>} The valid settings over the defaults.
   * @throws {Error} When the request fails.
   */
  private async fetch(scopeUri?: string): Promise<EditorSettings> {
    // Both sections come back in one answer, in the order they are asked for.
    const [own, htmlAutoClose] = await this.connection.workspace.getConfiguration([
      { scopeUri, section: 'silverstripe' },
      { scopeUri, section: 'html.autoClosingTags' },
    ]);
    return { own: applySettings(DEFAULTS, own), htmlAutoClose: htmlAutoClose !== false };
  }
}

/**
 * Turns a mode into yes or no.
 *
 * @param {AutoCloseMode} mode - The value of the setting.
 * @param {boolean} inherited - What `inherit` stands for.
 * @returns {boolean} Whether it is on.
 */
function resolveMode(mode: AutoCloseMode, inherited: boolean): boolean {
  return mode === 'inherit' ? inherited : mode === 'enabled';
}

/**
 * `base` with every valid value in `raw` put over it.
 *
 * @param {SilverStripeSettings} base - The settings to start from, which are not changed.
 * @param {unknown} raw - What was given.  It can be anything, as it is not checked yet.
 * @returns {SilverStripeSettings} The combined settings.
 */
export function applySettings(base: SilverStripeSettings, raw: unknown): SilverStripeSettings {
  const { diagnostics, format, autoClose, autoRename, extractInclude, inlayHints, codeLens, index } =
    asObject(raw);

  // Rules are not checked by name, so that this file need not know them all.
  const levels = Object.entries(asObject(diagnostics)).filter(([, level]) => oneOf(LEVELS)(level));
  return {
    diagnostics: { ...base.diagnostics, ...(Object.fromEntries(levels) as DiagnosticLevels) },
    format: applyValid(base.format, format, {
      /**
       * Null leaves it to the editor.
       *
       * @param {unknown} v - The value given.
       * @returns {boolean} Whether it is null or a number that is not negative.
       */
      indentSize: (v) => v === null || isCount(v),
      /**
       * Null leaves it to the editor.
       *
       * @param {unknown} v - The value given.
       * @returns {boolean} Whether it is null, true or false.
       */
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
      /**
       * There must be a folder to put includes in.
       *
       * @param {unknown} v - The value given.
       * @returns {boolean} Whether it is a list of texts that is not empty.
       */
      directories: (v) => isStringArray(v) && (v as string[]).length > 0,
      askForDirectory: oneOf(ASK_FOR_DIRECTORY),
      naming: oneOf(NAMING),
      /**
       * Without `${name}`, every include would get the same name.
       *
       * @param {unknown} v - The value given.
       * @returns {boolean} Whether it is a text that contains it.
       */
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
      /**
       * Null means the user has not answered yet.
       *
       * @param {unknown} v - The value given.
       * @returns {boolean} Whether it is null, true or false.
       */
      enabled: (v) => v === null || isBoolean(v),
      includeVendor: isBoolean,
      exclude: isStringArray,
      includeFolders: isStringArray,
      /**
       * It becomes part of a file name, so only simple values are accepted.
       *
       * @param {unknown} v - The value given.
       * @returns {boolean} Whether it has only letters, digits, `_` and `-`.
       */
      locale: (v) => isString(v) && /^[\w-]+$/.test(v as string),
    }),
  };
}

/** Whether a value is allowed for a setting. */
type Check = (value: unknown) => boolean;

/**
 * `base` with the values in `raw` that pass their check.  Unknown names are ignored.
 *
 * @param {T} base - The group of settings to start from, which is not changed.
 * @param {unknown} raw - What was given for the group.
 * @param {Record<keyof T, Check>} checks - The check for each setting.
 * @returns {T} The combined group.
 */
function applyValid<T extends object>(base: T, raw: unknown, checks: Record<keyof T, Check>): T {
  const given = asObject(raw);
  // Going through the checks, and not the values, is what leaves out unknown names.
  const values = Object.entries<Check>(checks)
    .filter(([name, isValid]) => isValid(given[name]))
    .map(([name]) => [name, given[name]]);
  return { ...base, ...Object.fromEntries(values) };
}

/**
 * Settings come from files people edit, so anything that isn't an object counts as empty.
 *
 * @param {unknown} value - Anything.
 * @returns {Record<string, unknown>} The value itself, or an empty object.
 */
function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * Accepts a switch.
 *
 * @param {unknown} value - The value given.
 * @returns {boolean} Whether it is true or false.
 */
const isBoolean: Check = (value) => typeof value === 'boolean';
/**
 * Accepts any text, even an empty one.
 *
 * @param {unknown} value - The value given.
 * @returns {boolean} Whether it is a text.
 */
const isString: Check = (value) => typeof value === 'string';
/**
 * Accepts a number for a length or a size.
 *
 * @param {unknown} value - The value given.
 * @returns {boolean} Whether it is a number that is not negative.
 */
const isCount: Check = (value) => typeof value === 'number' && value >= 0;
/**
 * Accepts a list of texts, even an empty one.
 *
 * @param {unknown} value - The value given.
 * @returns {boolean} Whether it is a list with nothing but texts.
 */
const isStringArray: Check = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string');
/**
 * Makes a check for a setting with a fixed set of values.
 *
 * @param {readonly unknown[]} allowed - The values.
 * @returns {Check} The check.
 */
const oneOf =
  (allowed: readonly unknown[]): Check =>
  (value) =>
    allowed.includes(value);
