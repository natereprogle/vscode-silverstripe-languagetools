/**
 * translationIndex.ts
 *
 * The strings in every indexed `lang/*.yml`, for `<%t Some.KEY %>`.
 *
 * SilverStripe joins the levels below the locale with dots, so
 * `en: App\Page: { GREETING: Hello }` is the key `App\Page.GREETING`.
 */

/** One string in one language file. */
export interface Translation {
  /** The full key without the locale, e.g. `App\Page.GREETING`. */
  key: string;
  text: string;
  /** The top-level key of the file, e.g. `en` or `en_GB`. */
  locale: string;
  filePath: string;
  /** Where the key is, counting from zero. */
  line: number;
  character: number;
}

/** What may follow a key when its text has plural forms. */
const PLURALS = ['', '.one', '.other', '.zero', '.two', '.few', '.many'];

/** Every translation by file, and by key when first asked for. */
export class TranslationIndex {
  /** Absolute path → the strings in that file. */
  private readonly files = new Map<string, Translation[]>();
  /** Key → its translations.  Built on first use. */
  private byKey: Map<string, Translation[]> | null = null;

  /**
   * How many language files are indexed.
   *
   * @returns {number} The number of files, not of strings.
   */
  get size(): number {
    return this.files.size;
  }

  /**
   * Whether a language file is indexed.
   *
   * @param {string} filePath - Absolute path of the file.
   * @returns {boolean} True when it has been added and not deleted since.
   */
  has(filePath: string): boolean {
    return this.files.has(filePath);
  }

  /**
   * Index a language file, replacing what was known from it before.
   *
   * @param {string} filePath - Absolute path of the YAML file.
   * @param {string} content - Text of the file.
   * @returns {void} Nothing.  The index is updated in place.
   */
  set(filePath: string, content: string): void {
    this.files.set(filePath, parseTranslations(content, filePath));
    this.byKey = null;
  }

  /**
   * Forget a language file.
   *
   * @param {string} filePath - Absolute path of the file.  May be one that was never
   *   indexed.
   * @returns {void} Nothing.  The index is updated in place.
   */
  delete(filePath: string): void {
    this.files.delete(filePath);
    this.byKey = null;
  }

  /**
   * Whether a key has a translation in any language.  Plurals are stored one level down:
   * `KEY: { one: ..., other: ... }`.
   *
   * @param {string} key - Full key as in `<%t App\Page.GREETING %>`.
   * @returns {boolean} True when the key or one of its plural forms is in a language
   *   file.
   */
  exists(key: string): boolean {
    return PLURALS.some((p) => this.index().has(key + p));
  }

  /**
   * Every key in any language.  Plural forms are listed separately, e.g. `KEY.one`.
   *
   * @returns {string[]} The keys, each of them once.
   */
  keys(): string[] {
    return [...this.index().keys()];
  }

  /**
   * Every translation of a key, those for `locale` (or its language) first.
   *
   * @param {string} key - Full key, without a plural form.
   * @param {string} locale - Preferred locale, e.g. `en_GB`.
   * @returns {Translation[]} The translations, plural forms included; empty when there
   *   are none.
   */
  find(key: string, locale: string): Translation[] {
    /**
     * How far a translation is from the preferred locale.
     *
     * @param {Translation} t - The translation to place.
     * @returns {number} 0 for the same locale, 1 for the same language, 2 for any other.
     */
    const rank = (t: Translation): number =>
      t.locale === locale ? 0 : language(t.locale) === language(locale) ? 1 : 2;
    return PLURALS.flatMap((p) => this.index().get(key + p) ?? []).sort((a, b) => rank(a) - rank(b));
  }

  /**
   * The translations by key, grouped the first time this is called after a change.
   *
   * @returns {Map<string, Translation[]>} The value of `byKey`, never null.
   */
  private index(): Map<string, Translation[]> {
    if (!this.byKey) {
      this.byKey = new Map();
      for (const translation of [...this.files.values()].flat()) {
        const known = this.byKey.get(translation.key);
        if (known) {
          known.push(translation);
        } else {
          this.byKey.set(translation.key, [translation]);
        }
      }
    }
    return this.byKey;
  }
}

/**
 * Whether a path is that of a language file, such as `lang/en.yml`.
 *
 * @param {string} filePath - Path with either kind of slash.
 * @returns {boolean} True for a YAML file directly inside a `lang` folder.
 */
export function isTranslationFile(filePath: string): boolean {
  return /[\\/]lang[\\/][\w-]+\.ya?ml$/.test(filePath);
}

/**
 * The language of a locale: `en_GB` and `en-GB` are both `en`.
 *
 * @param {string} locale - Locale with or without a region.
 * @returns {string} The language code in lower case.
 */
function language(locale: string): string {
  return locale.split(/[_-]/)[0].toLowerCase();
}

/**
 * `key: value`, where the key may be quoted.  Groups: indent, the key in double, single or
 * no quotes, value.
 */
const ENTRY_RE = /^(\s*)(?:"((?:\\.|[^"\\])*)"|'((?:''|[^'])*)'|([^\s#'"][^#]*?))\s*:(?:\s+(.*))?$/;

/**
 * Reads the subset of YAML that language files use: nested keys and strings.
 *
 * @param {string} yaml - Text of the file.
 * @param {string} filePath - Its path, to go into each result.
 * @returns {Translation[]} The strings in the order they appear.  Lines not understood
 *   are skipped.
 */
export function parseTranslations(yaml: string, filePath: string): Translation[] {
  const out: Translation[] = [];
  // The keys above the current line, found by their indentation.
  const parents: { indent: number; name: string }[] = [];
  const lines = yaml.split(/\r?\n/);

  for (let line = 0; line < lines.length; line += 1) {
    const m = ENTRY_RE.exec(lines[line]);
    if (!m || lines[line].trimStart().startsWith('#')) {
      continue;
    }
    const indent = m[1].length;
    // A line indented no deeper than a key is not inside it, so that key is finished.
    while (parents.length > 0 && parents[parents.length - 1].indent >= indent) {
      parents.pop();
    }
    // Undo the escapes of each quoting style: `\"` in double quotes, `''` in single.
    const name = m[2]?.replace(/\\(.)/g, '$1') ?? m[3]?.replace(/''/g, "'") ?? m[4];
    // A value may run over several lines, so remember where it started.
    const at = line;
    const value = (m[5] ?? '').trim();

    // A key without a value has more keys below it.
    if (value === '' || value.startsWith('#')) {
      parents.push({ indent, name });
      continue;
    }
    let text = value;
    // `|` and `>` start a block of text on the lines below.
    if (/^[|>][-+\d]*(?:\s+#.*)?$/.test(value)) {
      // The block goes on while lines are blank or indented deeper than the key.
      const block: string[] = [];
      while (line + 1 < lines.length && (lines[line + 1].trim() === '' || indentOf(lines[line + 1]) > indent)) {
        line += 1;
        block.push(lines[line].trim());
      }
      // `|` keeps the line breaks and `>` turns them into spaces.
      text = block.join(value.startsWith('|') ? '\n' : ' ').trim();
    } else {
      const quote = /^['"]/.exec(value)?.[0];
      // A quoted string may continue on the lines below.
      while (quote && !isClosed(text, quote) && line + 1 < lines.length) {
        line += 1;
        text += ` ${lines[line].trim()}`;
      }
      text = unquote(text, quote);
    }
    // The outermost key is the locale.  A value directly at that level has no key.
    const [locale, ...path] = [...parents.map((p) => p.name), name];
    if (path.length > 0) {
      out.push({ key: path.join('.'), text, locale, filePath, line: at, character: indent });
    }
  }
  return out;
}

/**
 * How far a line is indented.
 *
 * @param {string} line - One line of text.
 * @returns {number} The number of characters before the first that isn't a space.
 */
function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** A complete quoted string for each kind of quote.  Group 1 is what is inside. */
const QUOTED: Record<string, RegExp> = {
  "'": /^'((?:''|[^'])*)'/,
  '"': /^"((?:\\.|[^"\\])*)"/,
};

/**
 * Whether a quoted string has its closing quote yet.
 *
 * @param {string} text - Text that starts with the opening quote.
 * @param {string} quote - The quote it starts with, `'` or `"`.
 * @returns {boolean} True when the string is complete.
 */
function isClosed(text: string, quote: string): boolean {
  return QUOTED[quote].test(text);
}

/**
 * The value of a YAML string, without its quotes, escapes or trailing comment.
 *
 * @param {string} text - The string as written.
 * @param {string | undefined} quote - The quote it starts with, or undefined for a plain
 *   string.
 * @returns {string} The text it stands for.
 */
function unquote(text: string, quote: string | undefined): string {
  if (!quote) {
    return text.replace(/\s+#.*$/, '');
  }
  // Without a closing quote, take everything after the opening one.
  const inner = QUOTED[quote].exec(text)?.[1] ?? text.slice(1);
  // Single quotes only escape themselves, by doubling.  In double quotes a backslash does,
  // of which only `\n` needs more than dropping the backslash.
  return quote === "'"
    ? inner.replace(/''/g, "'")
    : inner.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
}
