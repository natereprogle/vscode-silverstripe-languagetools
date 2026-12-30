/**
 * translationIndex.ts
 *
 * The strings in every indexed `lang/*.yml`, for `<%t Some.KEY %>`.
 *
 * SilverStripe joins the levels below the locale with dots, so
 * `en: App\Page: { GREETING: Hello }` is the key `App\Page.GREETING`.
 */

export interface Translation {
  key: string;
  text: string;
  locale: string;
  filePath: string;
  line: number;
  character: number;
}

const PLURALS = ['', '.one', '.other', '.zero', '.two', '.few', '.many'];

export class TranslationIndex {
  private readonly files = new Map<string, Translation[]>();
  /** Key → its translations.  Built on first use. */
  private byKey: Map<string, Translation[]> | null = null;

  get size(): number {
    return this.files.size;
  }

  has(filePath: string): boolean {
    return this.files.has(filePath);
  }

  set(filePath: string, content: string): void {
    this.files.set(filePath, parseTranslations(content, filePath));
    this.byKey = null;
  }

  delete(filePath: string): void {
    this.files.delete(filePath);
    this.byKey = null;
  }

  /** Plurals are stored one level down: `KEY: { one: ..., other: ... }`. */
  exists(key: string): boolean {
    return PLURALS.some((p) => this.index().has(key + p));
  }

  keys(): string[] {
    return [...this.index().keys()];
  }

  /** Every translation of a key, those for `locale` (or its language) first. */
  find(key: string, locale: string): Translation[] {
    const rank = (t: Translation): number =>
      t.locale === locale ? 0 : language(t.locale) === language(locale) ? 1 : 2;
    return PLURALS.flatMap((p) => this.index().get(key + p) ?? []).sort((a, b) => rank(a) - rank(b));
  }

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

export function isTranslationFile(filePath: string): boolean {
  return /[\\/]lang[\\/][\w-]+\.ya?ml$/.test(filePath);
}

function language(locale: string): string {
  return locale.split(/[_-]/)[0].toLowerCase();
}

const ENTRY_RE = /^(\s*)(?:"((?:\\.|[^"\\])*)"|'((?:''|[^'])*)'|([^\s#'"][^#]*?))\s*:(?:\s+(.*))?$/;

/** Reads the subset of YAML that language files use: nested keys and strings. */
export function parseTranslations(yaml: string, filePath: string): Translation[] {
  const out: Translation[] = [];
  const parents: { indent: number; name: string }[] = [];
  const lines = yaml.split(/\r?\n/);

  for (let line = 0; line < lines.length; line += 1) {
    const m = ENTRY_RE.exec(lines[line]);
    if (!m || lines[line].trimStart().startsWith('#')) {
      continue;
    }
    const indent = m[1].length;
    while (parents.length > 0 && parents[parents.length - 1].indent >= indent) {
      parents.pop();
    }
    const name = m[2]?.replace(/\\(.)/g, '$1') ?? m[3]?.replace(/''/g, "'") ?? m[4];
    const at = line;
    const value = (m[5] ?? '').trim();

    if (value === '' || value.startsWith('#')) {
      parents.push({ indent, name });
      continue;
    }
    let text = value;
    if (/^[|>][-+\d]*(?:\s+#.*)?$/.test(value)) {
      const block: string[] = [];
      while (line + 1 < lines.length && (lines[line + 1].trim() === '' || indentOf(lines[line + 1]) > indent)) {
        line += 1;
        block.push(lines[line].trim());
      }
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
    const [locale, ...path] = [...parents.map((p) => p.name), name];
    if (path.length > 0) {
      out.push({ key: path.join('.'), text, locale, filePath, line: at, character: indent });
    }
  }
  return out;
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

const QUOTED: Record<string, RegExp> = {
  "'": /^'((?:''|[^'])*)'/,
  '"': /^"((?:\\.|[^"\\])*)"/,
};

function isClosed(text: string, quote: string): boolean {
  return QUOTED[quote].test(text);
}

function unquote(text: string, quote: string | undefined): string {
  if (!quote) {
    return text.replace(/\s+#.*$/, '');
  }
  const inner = QUOTED[quote].exec(text)?.[1] ?? text.slice(1);
  return quote === "'"
    ? inner.replace(/''/g, "'")
    : inner.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
}
