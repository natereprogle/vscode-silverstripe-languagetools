/**
 * phpExpressions.ts
 *
 * Reads the expressions in a PHP method far enough to say what they evaluate
 * to: what it returns, and what it hands to `customise()`.
 *
 * This only looks at one method, so the result is a small tree that may refer
 * to other classes (`$this->Author()->Posts()`).  `typeInference.ts` works
 * those out later, once every class is indexed.  Anything not understood is
 * `unknown`, never a guess.
 */

import type { TypeRef } from './phpParser';
import { matchBracket, splitTopLevel } from './phpText';

export type PhpExpr =
  | { kind: 'unknown' }
  /** `null`, or a bare `return;`.  Says nothing about the type. */
  | { kind: 'nothing' }
  /** `isFalse` for a literal `false`, which often stands for "none". */
  | { kind: 'scalar'; name: string; isFalse?: boolean }
  | { kind: 'type'; type: TypeRef }
  | { kind: 'this' }
  /** A class by name, on the left of `::` or as `Foo::class`.  May be `static` or `parent`. */
  | { kind: 'class'; name: string }
  | { kind: 'new'; name: string; args: PhpExpr[] }
  | { kind: 'member'; on: PhpExpr; name: string; isCall: boolean; args: PhpExpr[] }
  /** One item of a list. */
  | { kind: 'item'; of: PhpExpr }
  | { kind: 'array'; entries: ArrayEntry[] }
  /** A variable that is added to after it is assigned. */
  | { kind: 'filled'; of: PhpExpr; entries: ArrayEntry[] }
  | { kind: 'either'; options: PhpExpr[] }
  /** `$a + $b` and `array_merge($a, $b)`. */
  | { kind: 'merged'; parts: PhpExpr[] };

export interface ArrayEntry {
  /** Null for an item without a key, or with one that is worked out at runtime. */
  key: string | null;
  isKeyed: boolean;
  /** `...$other`, whose entries belong to this array. */
  isSpread: boolean;
  value: PhpExpr;
  line: number;
  character: number;
}

/** What is needed to know about the file around the method. */
export interface PhpSource {
  content: string;
  /** Comments and strings blanked. */
  code: string;
  /** Only comments blanked. */
  text: string;
  position(offset: number): { line: number; character: number };
  names: {
    resolve(name: string): string;
    type(raw: string | undefined): TypeRef | undefined;
    annotation(raw: string | undefined): string | undefined;
  };
}

interface Token {
  text: string;
  kind: 'string' | 'group' | 'code';
  start: number;
  /** For a group, after its closing bracket. */
  end: number;
}

interface Assignment {
  name: string;
  /** Applies from here on. */
  end: number;
  /** Always happens for code up to here; -1 when it may be skipped. */
  certainUntil: number;
  read(): PhpExpr;
}

interface Write {
  name: string;
  end: number;
  entry(): ArrayEntry;
}

const UNKNOWN: PhpExpr = { kind: 'unknown' };
const NOTHING: PhpExpr = { kind: 'nothing' };
const BOOL: PhpExpr = { kind: 'scalar', name: 'bool' };
const STRING: PhpExpr = { kind: 'scalar', name: 'string' };

const STRING_RE = /<<<[ \t]*(['"]?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/y;
const CODE_RE =
  /\d[\d_]*(?:\.\d+)?|\$?[\w\\]+|\?->|->|::|=>|\.\.\.|<=>|[=!]==?|<=|>=|&&|\|\||\?\?=?|\*\*|[-+*/.%]=|[^\s]/y;

const SCALARS: Record<string, string> = {
  string: 'string', int: 'int', integer: 'int', float: 'float', double: 'float',
  bool: 'bool', boolean: 'bool', true: 'bool', false: 'bool', array: 'array',
};
const FUNCTIONS: [RegExp, string][] = [
  [/^(?:_t|sprintf|implode|join|trim|[lr]trim|str_(?!contains|starts_with|ends_with|word_count|split)\w+|substr\w*|strto(?:lower|upper)|ucfirst|ucwords|lcfirst|date|number_format|nl2br|html\w+|strip_tags|json_encode|preg_replace\w*|basename|dirname|http_build_query|(?:raw)?urlencode|md5|sha1|get_class)$/, 'string'],
  [/^(?:count|sizeof|strlen|mb_strlen|time|strtotime|intval|strcmp)$/, 'int'],
  [/^(?:in_array|array_key_exists|is_\w+|isset|empty|class_exists|method_exists|file_exists|str_(?:contains|starts_with|ends_with)|preg_match)$/, 'bool'],
];
const COMPARISONS = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=', '&&', '||', 'instanceof', 'and', 'or', 'xor']);

export class FunctionBody {
  /** The body, without the functions and classes inside it. */
  private masked: string | null = null;
  private assigned: Assignment[] | null = null;
  private written: Write[] | null = null;
  private annotations: Map<string, PhpExpr> | null = null;

  /**
   * @param start Offset of its `{`.
   * @param params As written, e.g. `?Person $author = null`, with any `@param` type.
   */
  constructor(
    private readonly source: PhpSource,
    private readonly start: number,
    private readonly end: number,
    private readonly params: readonly { name: string; type: string | undefined }[]
  ) {}

  private get local(): string {
    return (this.masked ??= withoutNested(this.source.code.slice(this.start, this.end)));
  }

  /** Variables with an inline `@var`, which says what the code can't. */
  private get annotated(): Map<string, PhpExpr> {
    if (!this.annotations) {
      this.annotations = new Map();
      const body = this.source.content.slice(this.start, this.end);
      for (const m of body.matchAll(/\/\*\*?\s*@var\s+([^\s$*]+(?:<[^>\n]*>)?)\s+\$(\w+)/g)) {
        this.annotations.set(m[2], this.declared(this.source.names.annotation(m[1])));
      }
    }
    return this.annotations;
  }

  /** What each `return` gives, or none for a method without one. */
  returns(): PhpExpr[] {
    if (/\byield\b/.test(this.local)) {
      return [UNKNOWN];
    }
    return [...this.local.matchAll(/(?<![\w$>:])return\b/g)].map((m) => {
      const from = this.start + m.index + m[0].length;
      const to = this.endOfExpression(from);
      return this.source.text.slice(from, to).trim() ? this.read(from, to) : NOTHING;
    });
  }

  /** The object that the call at `arrow` is made on. */
  receiver(arrow: number): PhpExpr {
    return this.read(chainStart(this.source.code, arrow, this.start), arrow);
  }

  read(start: number, end: number): PhpExpr {
    return this.parse(this.tokens(start, end));
  }

  /* ── statements ────────────────────────────────────────────────────────── */

  private variable(name: string, at: number): PhpExpr {
    const annotated = this.annotated.get(name);
    if (annotated) {
      return annotated;
    }
    const options: PhpExpr[] = [];
    let since = -1;
    const before = this.assignments().filter((a) => a.name === name && a.end <= at);
    for (const assignment of before.reverse()) {
      options.push(assignment.read());
      if (at <= assignment.certainUntil) {
        since = assignment.end;
        break;
      }
    }
    if (since === -1) {
      const param = this.params.find((p) => p.name === name);
      if (param || options.length === 0) {
        options.push(param ? this.declared(param.type) : UNKNOWN);
      }
    }
    const value: PhpExpr = options.length === 1 ? options[0] : { kind: 'either', options };
    const entries = this.writes()
      .filter((w) => w.name === name && w.end <= at && w.end > since)
      .map((w) => w.entry());
    return entries.length > 0 ? { kind: 'filled', of: value, entries } : value;
  }

  private assignments(): Assignment[] {
    if (this.assigned) {
      return this.assigned;
    }
    const found: Assignment[] = (this.assigned = []);
    const blocks = blocksOf(this.local);
    const add = (m: RegExpMatchArray, name: string, end: number, read: () => PhpExpr): void => {
      const before = this.local.slice(0, m.index);
      const isStatement = /[;{}]\s*$/.test(before);
      const block = blocks.filter(([from, to]) => from < m.index! && m.index! < to).pop();
      let value: PhpExpr | undefined;
      found.push({
        name,
        end,
        certainUntil: isStatement && block ? this.start + block[1] : -1,
        read: () => (value ??= read()),
      });
    };
    for (const m of this.local.matchAll(/(?<![>:$]\s*)\$(\w+)\s*(?:\?\?)?=(?![=>])/g)) {
      const from = this.start + m.index + m[0].length;
      const to = this.endOfExpression(from);
      add(m, m[1], to, () => this.read(from, to));
    }
    for (const m of this.local.matchAll(/\bforeach\s*\(/g)) {
      const open = this.start + m.index + m[0].length - 1;
      const close = matchBracket(this.source.code, open);
      const loop = /^([\s\S]*)\sas\s+(?:[^=]*=>\s*)?&?\s*\$(\w+)\s*$/.exec(this.source.code.slice(open + 1, close));
      if (loop) {
        // Inside its block the loop variable is always the item.
        const body = this.source.code.indexOf('{', close);
        const until = /^\)\s*$/.test(this.source.code.slice(close, body)) ? matchBracket(this.source.code, body) : -1;
        add(m, loop[2], close, () => ({ kind: 'item', of: this.read(open + 1, open + 1 + loop[1].length) }));
        found[found.length - 1].certainUntil = until;
      }
    }
    return found.sort((a, b) => a.end - b.end);
  }

  /** `$data['Title'] = …`, `$items[] = …`, `$list->push(…)` and `$data->Title = …`. */
  private writes(): Write[] {
    if (this.written) {
      return this.written;
    }
    const found: Write[] = (this.written = []);
    const { code, text } = this.source;
    const add = (name: string, at: number, key: string | null, isKeyed: boolean, from: number, to: number): void => {
      let entry: ArrayEntry | undefined;
      found.push({
        name,
        end: to,
        entry: () =>
          (entry ??= { key, isKeyed, isSpread: false, value: this.read(from, to), ...this.source.position(at) }),
      });
    };
    for (const m of this.local.matchAll(/(?<![>:$]\s*)\$(\w+)\s*(?:\[([^[\]]*)\]|->\s*(\w+))\s*=(?![=>])/g)) {
      const from = this.start + m.index + m[0].length;
      const inside = this.start + m.index + m[0].indexOf('[') + 1;
      const key = m[3] ?? /^\s*(['"])(\w+)\1\s*$/.exec(text.slice(inside, inside + (m[2]?.length ?? 0)))?.[2] ?? null;
      const at = m[3] ? this.start + m.index + m[0].lastIndexOf(m[3]) : inside + (key ? 1 : 0);
      const isKeyed = m[3] !== undefined || text.slice(inside, inside + m[2].length).trim() !== '';
      add(m[1], at, key, isKeyed, from, this.endOfExpression(from));
    }
    for (const m of this.local.matchAll(/(?<![>:$]\s*)\$(\w+)\s*->\s*(?:push|add|unshift)\s*\(/g)) {
      const from = this.start + m.index + m[0].length;
      add(m[1], from, null, false, from, matchBracket(code, from - 1));
    }
    return found;
  }

  private endOfExpression(from: number): number {
    const { code } = this.source;
    for (let i = from; i < this.end; i += 1) {
      if (';,)]}'.includes(code[i])) {
        return i;
      }
      if ('([{'.includes(code[i])) {
        i = matchBracket(code, i);
      }
    }
    return this.end;
  }

  private declared(raw: string | undefined): PhpExpr {
    const type = this.source.names.type(raw);
    const scalar = SCALARS[(raw ?? '').replace(/^\?|\|null$/g, '').toLowerCase()];
    return type ? { kind: 'type', type } : scalar ? { kind: 'scalar', name: scalar } : UNKNOWN;
  }

  /* ── expressions ───────────────────────────────────────────────────────── */

  /** Tokens at the top level; whatever is in brackets is one token. */
  private tokens(start: number, end: number): Token[] {
    const { code, text } = this.source;
    const out: Token[] = [];
    for (let i = start; i < end; ) {
      if (/\s/.test(text[i])) {
        i += 1;
        continue;
      }
      const isString = /\s/.test(code[i]);
      if (!isString && '([{'.includes(code[i])) {
        const close = Math.min(matchBracket(code, i) + 1, end);
        out.push({ text: code[i], kind: 'group', start: i, end: close });
        i = close;
        continue;
      }
      const re = isString ? STRING_RE : CODE_RE;
      re.lastIndex = i;
      const found = re.exec(isString ? text : code)?.[0] ?? text[i];
      out.push({ text: found, kind: isString ? 'string' : 'code', start: i, end: i + found.length });
      i += found.length;
    }
    return out;
  }

  /** Loosest operators first, so what is left at the end is a single value. */
  private parse(tokens: Token[]): PhpExpr {
    const find = (...wanted: string[]): number =>
      tokens.findIndex((t) => t.kind === 'code' && wanted.includes(t.text.toLowerCase()));
    const first = tokens[0];
    if (!first) {
      return UNKNOWN;
    }
    if (first.kind === 'code' && /^(?:fn|function|match|static|include|require)$/i.test(first.text) && tokens[1]?.text !== '::') {
      return UNKNOWN;
    }
    if (first.text.toLowerCase() === 'throw') {
      return NOTHING;
    }
    const assign = find('=', '??=');
    if (assign > 0) {
      return this.parse(tokens.slice(assign + 1));
    }
    const question = find('?');
    if (question > 0) {
      const colon = tokens.findIndex((t, i) => i > question && t.kind === 'code' && t.text === ':');
      const yes = colon === question + 1 ? tokens.slice(0, question) : tokens.slice(question + 1, colon);
      return { kind: 'either', options: [this.parse(yes), this.parse(tokens.slice(colon + 1))] };
    }
    const fallback = find('??');
    if (fallback > 0) {
      return {
        kind: 'either',
        options: [this.parse(tokens.slice(0, fallback)), this.parse(tokens.slice(fallback + 1))],
      };
    }
    if (first.text === '!' || find(...COMPARISONS) !== -1) {
      return BOOL;
    }
    if (find('.') > 0) {
      return STRING;
    }
    if (find('+', '-', '*') > 0) {
      const parts: Token[][] = [[]];
      for (const token of tokens) {
        if (token.kind === 'code' && /^[-+*]$/.test(token.text)) {
          parts.push([]);
        } else {
          parts[parts.length - 1].push(token);
        }
      }
      return { kind: 'merged', parts: parts.map((p) => this.parse(p)) };
    }
    if (first.kind === 'code' && /^[-+@&]$/.test(first.text)) {
      return this.parse(tokens.slice(1));
    }
    const cast =
      first.text === '(' && tokens.length > 1 && /^\(\s*(\w+)\s*\)$/.exec(this.source.code.slice(first.start, first.end));
    if (cast && SCALARS[cast[1].toLowerCase()]) {
      return { kind: 'scalar', name: SCALARS[cast[1].toLowerCase()] };
    }
    return first.text.toLowerCase() === 'clone' ? this.parse(tokens.slice(1)) : this.chain(tokens);
  }

  /** `$this->Author()->Posts()`, `Post::get()->first()`, `new Foo(…)`. */
  private chain(tokens: Token[]): PhpExpr {
    let [value, i] = this.primary(tokens);
    while (i < tokens.length) {
      const [link, name, group] = [tokens[i], tokens[i + 1], tokens[i + 2]];
      if (link.kind === 'group' && link.text === '[') {
        const isKey = this.tokens(link.start + 1, link.end - 1)[0]?.kind === 'string';
        value = isKey ? UNKNOWN : { kind: 'item', of: value };
        i += 1;
        continue;
      }
      if (!/^(?:\?->|->|::)$/.test(link.text) || !/^[A-Za-z_]\w*$/.test(name?.text ?? '')) {
        return UNKNOWN;
      }
      const isCall = group?.kind === 'group' && group.text === '(';
      if (link.text === '::' && !isCall) {
        if (name.text.toLowerCase() !== 'class') {
          return UNKNOWN; // A constant.
        }
        i += 2; // `Foo::class` is already the class.
        continue;
      }
      value = { kind: 'member', on: value, name: name.text, isCall, args: isCall ? this.args(group) : [] };
      i += isCall ? 3 : 2;
    }
    return value;
  }

  /** The first value of a chain, and how many tokens it takes. */
  private primary(tokens: Token[]): [PhpExpr, number] {
    const [first, second, third] = tokens;
    const word = first.text.toLowerCase();
    if (first.kind === 'string') {
      return [STRING, 1];
    }
    if (first.kind === 'group') {
      return first.text === '['
        ? [this.array(first), 1]
        : [first.text === '(' ? this.read(first.start + 1, first.end - 1) : UNKNOWN, 1];
    }
    if (/^\d/.test(word)) {
      return [{ kind: 'scalar', name: word.includes('.') ? 'float' : 'int' }, 1];
    }
    if (word.startsWith('$')) {
      return [word === '$this' ? { kind: 'this' } : this.variable(first.text.slice(1), first.start), 1];
    }
    if (word === 'new') {
      const isNamed = second && /^[A-Za-z_\\][\w\\]*$/.test(second.text) && second.text.toLowerCase() !== 'class';
      const hasArgs = third?.kind === 'group' && third.text === '(';
      return isNamed
        ? [{ kind: 'new', name: this.className(second.text), args: hasArgs ? this.args(third) : [] }, hasArgs ? 3 : 2]
        : [UNKNOWN, tokens.length];
    }
    if (second?.text === '::') {
      return [{ kind: 'class', name: this.className(first.text) }, 1];
    }
    if (second?.kind === 'group' && second.text === '(') {
      return [this.call(word.replace(/^\\/, ''), second), 2];
    }
    if (word === 'null') {
      return [NOTHING, 1];
    }
    return [/^(?:true|false)$/.test(word) ? { ...BOOL, isFalse: word === 'false' } as PhpExpr : UNKNOWN, 1];
  }

  private call(name: string, group: Token): PhpExpr {
    if (name === 'array') {
      return this.array(group);
    }
    if (name === 'array_merge') {
      return { kind: 'merged', parts: this.args(group) };
    }
    if (name === 'compact') {
      const entries = this.tokens(group.start + 1, group.end - 1)
        .filter((t) => t.kind === 'string')
        .map((t) => this.entry(t.text.slice(1, -1), t.start + 1, this.variable(t.text.slice(1, -1), t.start)));
      return { kind: 'array', entries };
    }
    if (name === 'singleton') {
      const [cls] = this.args(group);
      return cls?.kind === 'class' ? { kind: 'new', name: cls.name, args: [] } : UNKNOWN;
    }
    const known = FUNCTIONS.find(([re]) => re.test(name));
    return known ? { kind: 'scalar', name: known[1] } : UNKNOWN;
  }

  private args(group: Token): PhpExpr[] {
    return this.partsOf(group).map(([from, to]) => this.read(from, to));
  }

  private array(group: Token): PhpExpr {
    const entries = this.partsOf(group).map(([from, to]): ArrayEntry => {
      const tokens = this.tokens(from, to);
      const arrow = tokens.findIndex((t) => t.kind === 'code' && t.text === '=>');
      if (arrow === -1) {
        const isSpread = tokens[0].text === '...';
        const value = this.parse(isSpread ? tokens.slice(1) : tokens);
        return { key: null, isKeyed: false, isSpread, value, ...this.source.position(tokens[0].start) };
      }
      const key = arrow === 1 && tokens[0].kind === 'string' ? tokens[0].text.slice(1, -1) : '';
      const value = this.parse(tokens.slice(arrow + 1));
      return this.entry(/^[A-Za-z_]\w*$/.test(key) ? key : null, tokens[0].start + 1, value);
    });
    return { kind: 'array', entries };
  }

  private entry(key: string | null, at: number, value: PhpExpr): ArrayEntry {
    return { key, isKeyed: true, isSpread: false, value, ...this.source.position(at) };
  }

  private partsOf(group: Token): [number, number][] {
    const { code, text } = this.source;
    return splitTopLevel(code, group.start + 1, group.end - 1).filter((part) => text.slice(...part).trim());
  }

  private className(name: string): string {
    const word = name.toLowerCase();
    return word === 'static' || word === 'self' ? 'static' : word === 'parent' ? word : this.source.names.resolve(name);
  }
}

/** Blank the bodies of closures and anonymous classes, which return for themselves. */
function withoutNested(code: string): string {
  let out = code;
  for (const m of code.matchAll(/\bfunction\s*&?\s*\([^{;]*\{|\bnew\s+class\b[^{;]*\{/g)) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    out = out.slice(0, open + 1) + out.slice(open + 1, close).replace(/[^\n]/g, ' ') + out.slice(close);
  }
  return out;
}

/** `[start, end]` of every `{ }`, outermost first. */
function blocksOf(code: string): [number, number][] {
  const blocks: [number, number][] = [];
  const open: number[] = [];
  for (let i = 0; i < code.length; i += 1) {
    if (code[i] === '{') {
      open.push(i);
    } else if (code[i] === '}' && open.length > 0) {
      blocks.push([open.pop()!, i]);
    }
  }
  // The body's own brace may be left out of `code`.
  blocks.push(...open.map((from): [number, number] => [from, code.length]));
  return blocks.sort((a, b) => a[0] - b[0]);
}

/** Where the chain that ends at `end` begins, reading backwards. */
function chainStart(code: string, end: number, limit: number): number {
  let i = end;
  let expectsLink = false;
  while (i > limit) {
    const before = code.slice(limit, i).trimEnd();
    const last = limit + before.length - 1;
    if (expectsLink) {
      const link = /(?:\?->|->|::)$/.exec(before)?.[0];
      if (!link) {
        break;
      }
      i = last + 1 - link.length;
      expectsLink = false;
      continue;
    }
    let at = last + 1;
    while (at > limit && ')]'.includes(code[at - 1])) {
      at = openingBracket(code, at - 1, limit);
      while (at > limit && /\s/.test(code[at - 1])) {
        at -= 1;
      }
    }
    const word = /\$?[\w\\]+$/.exec(code.slice(Math.max(limit, at - 200), at))?.[0] ?? '';
    // `return (…)->x()`: the keyword is not part of the chain.
    i = /^(?:return|echo|print|and|or|if|while)$/i.test(word) ? at : at - word.length;
    expectsLink = true;
  }
  return i;
}

function openingBracket(code: string, close: number, limit: number): number {
  let depth = 0;
  for (let i = close; i > limit; i -= 1) {
    if (')]}'.includes(code[i])) {
      depth += 1;
    } else if ('([{'.includes(code[i])) {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return limit;
}
