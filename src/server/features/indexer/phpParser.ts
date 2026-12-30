/**
 * phpParser.ts
 *
 * Extracts from a PHP file everything a template can reach: classes, methods,
 * properties, `$db` / relation / `$casting` config, docblock annotations,
 * extensions, and the templates the class renders.
 *
 * Regex based on purpose: no PHP runtime is needed and a whole project parses
 * in well under a second.  Comments and strings are blanked first (keeping
 * offsets) so they can never be mistaken for code.
 */

import { normaliseName } from './templateIndex';

export interface TypeRef {
  /** Class name, `'static'` for the owning class, or null when unknown. */
  name: string | null;
  /** True for lists; `name` is then the type of each item. */
  list: boolean;
}

/** `casting` entries only describe the type of a method declared elsewhere. */
export type MemberKind = 'method' | 'property' | 'db' | 'relation' | 'casting';

export interface PhpMember {
  name: string;
  kind: MemberKind;
  /** FQCN of the declaring class. */
  owner: string;
  filePath: string;
  line: number;
  character: number;
  type?: TypeRef;
  /** The PHP type or config value as written, for display. */
  detail?: string;
  doc?: string;
  isPublic: boolean;
  /** Methods only. */
  params?: PhpParam[];
}

export interface PhpParam {
  /** As written in PHP, e.g. `int $width = 100`. */
  label: string;
  name: string;
  required: boolean;
  variadic: boolean;
  /** From `@param`. */
  doc?: string;
}

export interface PhpClass {
  fqcn: string;
  shortName: string;
  parent: string | null;
  /** Traits and `$extensions`, whose members are merged into this class. */
  mixins: string[];
  filePath: string;
  line: number;
  character: number;
  members: PhpMember[];
  /** Template names rendered by this class, e.g. through `renderWith()`. */
  templates: string[];
  /** Those of `templates` it may render for another object, as in `$form->setTemplate('Form')`. */
  lentTemplates: string[];
  /** Strings in its code that could be a template's name. */
  literals: string[];
  /** Its members can't all be listed: it has `__get`, or `customise($data)`. */
  isDynamic: boolean;
  /** Names its code may give to a template, e.g. `customise(['Total' => 1])`. */
  providedNames: string[];
}

const OPAQUE_RE =
  /<<<[ \t]*(['"]?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#(?!\[)[^\n]*|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/g;
const CLASS_RE =
  /(?<![:\w$>\\])(?:class|trait|interface)\s+(\w+)(?:\s+extends\s+([\w\\]+))?[^{;]*\{/g;
const METHOD_RE =
  /((?:(?:public|protected|private|static|abstract|final)\s+)*)function\s+&?\s*(\w+)\s*\(/g;
const PROPERTY_RE =
  /\b(public|protected|private|var)\s+((?:(?:static|readonly)\s+)*)(\??[\w\\|&]+\s+)?\$(\w+)/g;
const CONFIG_RE =
  /\bstatic\s+(?:\??[\w\\|]+\s+)?\$(db|fixed_fields|casting|has_one|belongs_to|has_many|many_many|belongs_many_many|extensions|template|templates|controller_template)\s*=\s*/g;
/** Up to the `(` of a call whose first argument names a template. */
export const RENDER_CALL =
  '(?:->|::)\\s*(?:renderWith|setTemplate|setHTMLTemplate|setPlainTemplate|setFieldHolderTemplate)\\s*\\(|\\bSSViewer(?:::create)?\\s*\\(';
const RENDER_RE = new RegExp(RENDER_CALL, 'g');

/** Data handed to a template.  The number is which argument holds it. */
const DATA_CALLS: [RegExp, number][] = [
  [/->\s*(?:customise|setDynamicData)\s*\(/g, 0],
  [/->\s*renderWith\s*\(/g, 1],
];
const PROVIDED_RE = /(['"])([A-Za-z_]\w*)\1\s*(?:=>|\]\s*=(?!=))|->\s*([A-Za-z_]\w*)\s*=(?![=>])/g;

/** What comes before `->renderWith()` when an object renders itself. */
const OWN_RENDER_RE = /\$this\s*(?:->\s*customise\s*\([\s\S]*\)\s*)?$/;
const LITERAL_RE = /(['"])([A-Za-z_][\w\\/-]*)\1/g;

const LIST_CONFIG = new Set(['has_many', 'many_many', 'belongs_many_many']);
const PRIMITIVES = new Set([
  'string', 'int', 'integer', 'float', 'double', 'bool', 'boolean', 'true', 'false', 'array',
  'void', 'null', 'mixed', 'never', 'object', 'iterable', 'callable', 'resource', 'scalar',
]);

function mask(content: string): { code: string; text: string } {
  const blank = (s: string): string => s.replace(/[^\n]/g, ' ');
  return {
    /** Comments and strings blanked: safe to match structure against. */
    code: content.replace(OPAQUE_RE, blank),
    /** Only comments blanked: safe to read string values from. */
    text: content.replace(OPAQUE_RE, (s) => (/^(?:\/|#)/.test(s) ? blank(s) : s)),
  };
}

/** A template named by a string in PHP.  The offsets leave out the quotes. */
export interface RenderedName {
  /** With `/` between its parts, however it was written. */
  name: string;
  start: number;
  end: number;
}

export interface RenderCall {
  /** E.g. `renderWith`, or `SSViewer` for its constructor. */
  method: string;
  names: RenderedName[];
  /** Given a list, SilverStripe uses the first that exists. */
  isList: boolean;
  /** Every name is a plain string, so nothing is decided at runtime. */
  isFixed: boolean;
}

/** Calls that name a template, e.g. `->renderWith(['App/Card', 'Page'])`. */
export function renderCalls(content: string): RenderCall[] {
  const { code, text } = mask(content);
  return [...code.matchAll(RENDER_RE)].flatMap((m) => {
    const open = m.index + m[0].length - 1;
    const [argument] = splitTopLevel(code, open + 1, matchBracket(code, open));
    if (!argument) {
      return [];
    }
    const array = /^\s*(?:array\s*\(|\[)/.exec(code.slice(...argument));
    const inside = array ? argument[0] + array[0].length : 0;
    const entries = array
      ? splitTopLevel(code, inside, matchBracket(code, inside - 1)).filter((e) => text.slice(...e).trim())
      : [argument];
    const names = entries.flatMap(([from, to]) => {
      const literal = /^(\s*(['"]))([\w\\/-]*)\2\s*$/.exec(text.slice(from, to));
      const start = from + (literal?.[1].length ?? 0);
      return literal
        ? { name: literal[3].replace(/\\+/g, '/'), start, end: start + literal[3].length }
        : [];
    });
    return {
      method: /(\w+)(?:::create)?\s*\($/.exec(m[0])![1],
      names,
      isList: array !== null,
      isFixed: names.length === entries.length && names.every((n) => n.name),
    };
  });
}

export function parsePhp(content: string, filePath: string): PhpClass[] {
  const { code, text } = mask(content);

  const classes: PhpClass[] = [];
  const position = positionFinder(content);
  const matches = [...code.matchAll(CLASS_RE)];
  if (matches.length === 0) {
    return classes;
  }
  const names = new NameResolver(code.slice(0, matches[0].index));

  for (const m of matches) {
    const bodyStart = m.index + m[0].length - 1;
    const bodyEnd = matchBracket(code, bodyStart);
    const fqcn = names.declare(m[1]);
    const cls: PhpClass = {
      fqcn,
      shortName: m[1],
      parent: m[2] ? names.resolve(m[2]) : null,
      mixins: [],
      filePath,
      ...position(m.index + m[0].indexOf(m[1], 5)),
      members: [],
      templates: [],
      lentTemplates: [],
      literals: [],
      isDynamic: false,
      providedNames: [],
    };
    const add = (offset: number, member: Omit<PhpMember, 'owner' | 'filePath' | 'line' | 'character'>): void => {
      cls.members.push({ ...member, owner: fqcn, filePath, ...position(offset) });
    };

    readConfig(code, text, bodyStart, bodyEnd, names, cls, add);
    readMethods(content, code, text, bodyStart, bodyEnd, names, add);
    readTemplateData(code, text, bodyStart, bodyEnd, cls);

    for (const p of within(PROPERTY_RE, code, bodyStart, bodyEnd)) {
      if (!p[2].includes('static')) {
        add(p.index + p[0].length - p[4].length, {
          name: p[4],
          kind: 'property',
          detail: p[3]?.trim(),
          type: names.type(p[3]),
          isPublic: p[1] === 'public' || p[1] === 'var',
        });
      }
    }
    for (const t of within(/^[ \t]*use\s+([\w\\,\s]+)[;{]/gm, code, bodyStart, bodyEnd)) {
      cls.mixins.push(...t[1].split(',').map((n) => names.resolve(n.trim())));
    }
    for (const r of within(RENDER_RE, code, bodyStart, bodyEnd)) {
      const open = r.index + r[0].length - 1;
      const [firstArg] = splitTopLevel(code, open + 1, matchBracket(code, open));
      if (firstArg) {
        const rendered = templateNames(text.slice(...firstArg), names, fqcn);
        cls.templates.push(...rendered);
        const statement = code.slice(bodyStart, r.index);
        if (!OWN_RENDER_RE.test(statement.slice(Math.max(...[';', '{', '}'].map((c) => statement.lastIndexOf(c))) + 1))) {
          cls.lentTemplates.push(...rendered);
        }
      }
    }
    cls.literals = [...new Set([...text.slice(bodyStart, bodyEnd).matchAll(LITERAL_RE)].map((l) => l[2]))];
    readAnnotations(docblockBefore(content, m.index), m.index, names, add);
    classes.push(cls);
  }
  return classes;
}

type AddMember = (
  offset: number,
  member: Omit<PhpMember, 'owner' | 'filePath' | 'line' | 'character'>
) => void;

function readConfig(
  code: string,
  text: string,
  start: number,
  end: number,
  names: NameResolver,
  cls: PhpClass,
  add: AddMember
): void {
  for (const m of within(CONFIG_RE, code, start, end)) {
    const key = m[1];
    const valueStart = m.index + m[0].length;
    const array = /^(?:array\s*\(|\[)/.exec(code.slice(valueStart, valueStart + 12));
    const valueEnd = array
      ? matchBracket(code, valueStart + array[0].length - 1)
      : code.indexOf(';', valueStart);

    if (key.includes('template')) {
      cls.templates.push(...templateNames(text.slice(valueStart, valueEnd), names, cls.fqcn));
      continue;
    }
    if (!array) {
      continue;
    }
    for (const [from, to] of splitTopLevel(code, valueStart + array[0].length, valueEnd)) {
      const entry = text.slice(from, to);
      if (key === 'extensions') {
        const name = names.reference(entry.replace(/^[\s\S]*=>/, ''));
        if (name) {
          cls.mixins.push(name);
        }
        continue;
      }
      const pair = /^\s*(['"])(\w+)\1\s*=>\s*([\s\S]*)$/.exec(entry);
      if (!pair) {
        continue;
      }
      const [, , name, value] = pair;
      const offset = from + entry.indexOf(name);
      if (key === 'db' || key === 'fixed_fields' || key === 'casting') {
        const spec = names.reference(value) ?? '';
        const field = /^[\w\\]+/.exec(spec)?.[0];
        add(offset, {
          name,
          kind: key === 'casting' ? 'casting' : 'db',
          detail: /^\s*['"]/.test(value) ? value.trim().slice(1, -1) : field,
          type: field ? { name: dbFieldClass(field), list: false } : undefined,
          isPublic: true,
        });
        continue;
      }
      // `['class' => X]` is the long form of has_one.  A `through` relation
      // needs another class to resolve, so its item type is left unknown.
      const long = /['"]class['"]\s*=>\s*([^,\]]+)/.exec(value);
      const target = /^\s*(?:\[|array\b)/.test(value)
        ? long && names.reference(long[1])
        : names.reference(value);
      add(offset, {
        name,
        kind: 'relation',
        detail: key,
        type: { name: target ? target.split('.')[0] : null, list: LIST_CONFIG.has(key) },
        isPublic: true,
      });
    }
  }
}

function readMethods(
  content: string,
  code: string,
  text: string,
  start: number,
  end: number,
  names: NameResolver,
  add: AddMember
): void {
  for (const m of within(METHOD_RE, code, start, end)) {
    const name = m[2];
    if (name.startsWith('__')) {
      continue;
    }
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    const declared = /^\s*:\s*([?\w\\|&() \t]+)/.exec(code.slice(close + 1, close + 200))?.[1].trim();
    const doc = docblockBefore(content, m.index);
    const annotated = /@return\s+(\$this|[\w\\?|[\]]+(?:<[^>\n]*>+)?)/.exec(doc)?.[1];
    const declaredType = names.type(declared);
    const annotatedType = names.type(annotated);

    add(m.index + m[0].lastIndexOf(name), {
      name,
      kind: 'method',
      // An annotation can say what a list holds; a native type cannot.
      type: declaredType?.name ? declaredType : (annotatedType ?? declaredType),
      detail: annotatedType?.list ? annotated : (declared ?? annotated),
      doc: docSummary(doc),
      isPublic: !/\b(?:private|protected|static)\b/.test(m[1]),
      params: readParams(splitTopLevel(code, open + 1, close).map((p) => text.slice(...p)), doc),
    });
  }
}

/** What the class gives to templates beyond its own members. */
function readTemplateData(code: string, text: string, start: number, end: number, cls: PhpClass): void {
  const provided = new Set<string>();
  for (const m of within(METHOD_RE, code, start, end)) {
    if (/^__(?:get|call)$/i.test(m[2])) {
      cls.isDynamic = true;
    }
    const close = matchBracket(code, m.index + m[0].length - 1);
    const open = code.indexOf('{', close);
    const semicolon = code.indexOf(';', close);
    if (open === -1 || (semicolon !== -1 && semicolon < open)) {
      continue; // Abstract.
    }
    const body = text.slice(open, matchBracket(code, open));
    for (const name of body.matchAll(PROVIDED_RE)) {
      provided.add(name[2] ?? name[3]);
    }
    if (/^get_template_(?:global|iterator)_variables$/.test(m[2])) {
      for (const name of body.matchAll(/['"](\w+)['"]/g)) {
        provided.add(name[1]);
      }
    }
  }
  cls.providedNames = [...provided];

  for (const [re, index] of DATA_CALLS) {
    for (const m of within(re, code, start, end)) {
      const open = m.index + m[0].length - 1;
      const data = splitTopLevel(code, open + 1, matchBracket(code, open))[index];
      if (data && !/^\s*(?:\[|array\s*\()/.test(code.slice(...data))) {
        cls.isDynamic = true;
      }
    }
  }
}

function readParams(sources: string[], doc: string): PhpParam[] {
  return sources.flatMap((source) => {
    // Drop attributes and promoted-constructor modifiers.
    const label = source.replace(/#\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
    const name = /\$(\w+)/.exec(label)?.[1];
    if (!name) {
      return [];
    }
    const variadic = label.includes('...');
    return {
      label,
      name,
      variadic,
      required: !variadic && !label.includes('='),
      doc: new RegExp(`@param\\s+[^\\n$]*\\$${name}\\b[ \\t]*([^\\n]*)`).exec(doc)?.[1].replace(/\*\/$/, '').trim() || undefined,
    };
  });
}

/** `@property` and `@method` tags describe what `__get` / `__call` provide. */
function readAnnotations(doc: string, docEnd: number, names: NameResolver, add: AddMember): void {
  const start = docEnd - doc.length;
  for (const m of doc.matchAll(
    /@(property(?:-read)?|method)\s+(?:static\s+)?([\w\\?|[\]]+(?:<[^>\n]*>+)?)\s+\$?(\w+)/g
  )) {
    add(start + m.index + m[0].length - m[3].length, {
      name: m[3],
      kind: m[1] === 'method' ? 'method' : 'property',
      type: names.type(m[2]),
      detail: m[2],
      isPublic: true,
    });
  }
}

/** Short DB field names such as `Varchar(255)` live in the ORM namespace. */
function dbFieldClass(name: string): string {
  return name.includes('\\')
    ? name
    : `SilverStripe\\ORM\\FieldType\\DB${name.replace(/^DB(?=[A-Z])/, '')}`;
}

/** `'App/Card'`, `Card::class . '_wide'`, `static::class` → template names. */
function templateNames(expression: string, names: NameResolver, self: string): string[] {
  const out: string[] = [];
  for (const m of expression.matchAll(
    /([\w\\]+)::class(?:\s*\.\s*['"]([\w]+)['"])?|(?:=>\s*)?(['"])([\w\\/-]+)\3(?!\s*=>)/g
  )) {
    const name = m[1]
      ? (/^(?:static|self)$/.test(m[1]) ? self : names.resolve(m[1])) + (m[2] ?? '')
      : m[4];
    // `Includes/Card` is a path; everywhere else that template is `Card`.
    out.push(normaliseName(name.replace(/\\+/g, '/')));
  }
  return out;
}

class NameResolver {
  private readonly namespace: string;
  private readonly imports = new Map<string, string>();

  constructor(header: string) {
    this.namespace = /\bnamespace\s+([\w\\]+)/.exec(header)?.[1] ?? '';
    for (const m of header.matchAll(/^\s*use\s+(?!function\b|const\b)([\w\\]+)(?:\{([^}]*)\})?(?:\s+as\s+(\w+))?\s*;/gm)) {
      const imported = m[2]
        ? m[2].split(',').map((part) => part.trim().split(/\s+as\s+/)).filter(([name]) => name)
        : [['', m[3]]];
      for (const [name, alias] of imported) {
        const full = (m[1] + name).replace(/^\\/, '');
        this.imports.set((alias ?? full.slice(full.lastIndexOf('\\') + 1)).toLowerCase(), full);
      }
    }
  }

  declare(name: string): string {
    return this.namespace ? `${this.namespace}\\${name}` : name;
  }

  resolve(name: string): string {
    if (name.startsWith('\\')) {
      return name.slice(1);
    }
    const [head, ...rest] = name.split('\\');
    const imported = this.imports.get(head.toLowerCase());
    return imported ? [imported, ...rest].join('\\') : this.declare(name);
  }

  /** The class named by a `Foo::class` or `'App\\Foo'` expression. */
  reference(expression: string): string | null {
    const constant = /^\s*([\w\\]+)::class/.exec(expression);
    if (constant) {
      return this.resolve(constant[1]);
    }
    const literal = /^\s*(['"])([\s\S]*?)\1/.exec(expression);
    return literal ? literal[2].replace(/\\\\/g, '\\').replace(/^\\/, '') : null;
  }

  type(raw: string | undefined): TypeRef | undefined {
    if (!raw) {
      return undefined;
    }
    // Split unions, but not the commas or pipes inside generics.
    for (const part of raw.trim().split(/[|&](?![^<]*>)/)) {
      const name = part.trim().replace(/^[?(]+|[)]+$/g, '');
      if (/^(?:static|self|\$this)$/i.test(name)) {
        return { name: 'static', list: false };
      }
      const item = /^([\w\\]+)\[\]$/.exec(name)?.[1] ?? /<(?:.*,\s*)?\??([\w\\&]+)>+$/.exec(name)?.[1];
      if (item) {
        if (/\bstatic\b/.test(item)) {
          return { name: 'static', list: true };
        }
        return { name: PRIMITIVES.has(item.toLowerCase()) ? null : this.resolve(item), list: true };
      }
      if (/List$/.test(name)) {
        return { name: null, list: true };
      }
      if (name && !PRIMITIVES.has(name.replace(/^\\/, '').toLowerCase())) {
        return { name: this.resolve(name), list: false };
      }
    }
    return undefined;
  }
}

/** Read a type written outside PHP, where no namespace or imports apply. */
export function parseType(raw: string): TypeRef | undefined {
  return new NameResolver('').type(raw);
}

/* ── text helpers ────────────────────────────────────────────────────────── */

function* within(re: RegExp, text: string, start: number, end: number): Generator<RegExpExecArray> {
  const scanner = new RegExp(re);
  scanner.lastIndex = start;
  let m: RegExpExecArray | null;
  while ((m = scanner.exec(text)) !== null && m.index < end) {
    yield m;
  }
}

/** Offset of the bracket closing the one at `open` (end of text if none). */
function matchBracket(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') {
      depth += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return code.length;
}

/** `[start, end]` of each non-empty comma-separated part. */
function splitTopLevel(code: string, start: number, end: number): [number, number][] {
  const parts: [number, number][] = [];
  let from = start;
  for (let i = start; i <= end; i += 1) {
    if (i === end || code[i] === ',') {
      // Strings are blanked in `code`, so test for width rather than content.
      if (i > from) {
        parts.push([from, i]);
      }
      from = i + 1;
    } else if ('([{'.includes(code[i])) {
      i = matchBracket(code, i);
    }
  }
  return parts;
}

/** The docblock directly above `offset`, up to and including the gap. */
function docblockBefore(content: string, offset: number): string {
  const before = content.slice(Math.max(0, offset - 6000), offset);
  const start = before.lastIndexOf('/**');
  if (start === -1) {
    return '';
  }
  const doc = before.slice(start);
  const gap = doc.slice(doc.indexOf('*/') + 2);
  return doc.includes('*/') && /^(?:\s|#\[[^\n]*\]|abstract|final|readonly)*$/.test(gap) ? doc : '';
}

function docSummary(doc: string): string | undefined {
  const lines = doc
    .replace(/^\/\*\*|\*\/[\s\S]*$/g, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\*?\s?/, '').trim());
  const tag = lines.findIndex((l) => l.startsWith('@'));
  const summary = lines.slice(0, tag === -1 ? undefined : tag).join('\n').trim();
  return summary && !/^\{@inheritdoc\}$/i.test(summary) ? summary : undefined;
}

function positionFinder(content: string): (offset: number) => { line: number; character: number } {
  const starts = [0];
  for (let i = content.indexOf('\n'); i !== -1; i = content.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (starts[mid] <= offset) {
        low = mid;
      } else {
        high = mid;
      }
    }
    return { line: low, character: offset - starts[low] };
  };
}
