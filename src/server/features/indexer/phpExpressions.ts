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

/** What an expression evaluates to, as a tree.  Only what matters for its type is kept. */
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

/** One item of an array, or something added to a variable later. */
export interface ArrayEntry {
  /** Null for an item without a key, or with one that is worked out at runtime. */
  key: string | null;
  /** Whether it has a key at all, even one that is not known. */
  isKeyed: boolean;
  /** `...$other`, whose entries belong to this array. */
  isSpread: boolean;
  value: PhpExpr;
  /** Where the key is, or the value when there is no key. */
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
  /**
   * Turn an offset into a line and character.
   *
   * @param offset - Offset in the file.
   * @returns Both counted from 0.
   */
  position(offset: number): { line: number; character: number };
  /** Turns names and types as written in this file into full ones. */
  names: {
    /**
     * The full name of a class.
     *
     * @param name - The class as written.
     * @returns Its name with the namespace.
     */
    resolve(name: string): string;
    /**
     * The class or list that a type stands for.
     *
     * @param raw - The type as written, if any.
     * @returns The type, or undefined when it names no class or list.
     */
    type(raw: string | undefined): TypeRef | undefined;
    /**
     * A docblock type in plain PHP terms.
     *
     * @param raw - The type as written, if any.
     * @returns The type, or undefined when it says nothing.
     */
    annotation(raw: string | undefined): string | undefined;
  };
}

/** A piece of an expression.  Anything in brackets is a single `group`, read separately. */
interface Token {
  text: string;
  kind: 'string' | 'group' | 'code';
  start: number;
  /** For a group, after its closing bracket. */
  end: number;
}

/** `$name = …`, or the variable of a `foreach`. */
interface Assignment {
  name: string;
  /** Applies from here on. */
  end: number;
  /** Always happens for code up to here; -1 when it may be skipped. */
  certainUntil: number;
  /**
   * Parse the value.
   *
   * @returns The assigned expression.
   */
  read(): PhpExpr;
}

/** Something added to a variable after it was assigned, such as `$data['Title'] = …`. */
interface Write {
  name: string;
  end: number;
  /**
   * Parse the value.
   *
   * @returns What was added.
   */
  entry(): ArrayEntry;
}

const UNKNOWN: PhpExpr = { kind: 'unknown' };
const NOTHING: PhpExpr = { kind: 'nothing' };
const BOOL: PhpExpr = { kind: 'scalar', name: 'bool' };
const STRING: PhpExpr = { kind: 'scalar', name: 'string' };

/**
 * A heredoc or nowdoc (group 1 is its quote, group 2 its closing word), or a string in
 * single or double quotes.  Sticky, so it only matches at `lastIndex`.
 */
const STRING_RE = /<<<[ \t]*(['"]?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/y;
/**
 * One token of code: a number, a name or variable, an operator, or any other single
 * character.  Longer operators come before those they start with.  Sticky.
 */
const CODE_RE =
  /\d[\d_]*(?:\.\d+)?|\$?[\w\\]+|\?->|->|::|=>|\.\.\.|<=>|[=!]==?|<=|>=|&&|\|\||\?\?=?|\*\*|[-+*/.%]=|[^\s]/y;

/** Names of plain types, and of casts, with the one name used for each here. */
const SCALARS: Record<string, string> = {
  string: 'string', int: 'int', integer: 'int', float: 'float', double: 'float',
  bool: 'bool', boolean: 'bool', true: 'bool', false: 'bool', array: 'array',
};
/** What common built-in functions return. */
const FUNCTIONS: [RegExp, string][] = [
  [/^(?:_t|sprintf|implode|join|trim|[lr]trim|str_(?!contains|starts_with|ends_with|word_count|split)\w+|substr\w*|strto(?:lower|upper)|ucfirst|ucwords|lcfirst|date|number_format|nl2br|html\w+|strip_tags|json_encode|preg_replace\w*|basename|dirname|http_build_query|(?:raw)?urlencode|md5|sha1|get_class)$/, 'string'],
  [/^(?:count|sizeof|strlen|mb_strlen|time|strtotime|intval|strcmp)$/, 'int'],
  [/^(?:in_array|array_key_exists|is_\w+|isset|empty|class_exists|method_exists|file_exists|str_(?:contains|starts_with|ends_with)|preg_match)$/, 'bool'],
];
/** Operators that always give true or false. */
const COMPARISONS = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=', '&&', '||', 'instanceof', 'and', 'or', 'xor']);

/**
 * Reads the expressions in one method body.  Assignments and writes are only looked for on
 * first use.
 */
export class FunctionBody {
  /** The body, without the functions and classes inside it. */
  private masked: string | null = null;
  /** Found on first use, like `written` and `annotations` below. */
  private assigned: Assignment[] | null = null;
  private written: Write[] | null = null;
  private annotations: Map<string, PhpExpr> | null = null;

  /**
   * Nothing is read until it is asked for.
   *
   * @param {PhpSource} source - The file around the method.
   * @param {number} start - Offset of its `{`.
   * @param {number} end - Offset of its `}`.
   * @param {readonly { name: string; type: string | undefined }[]} params - Its
   *   parameters.  A type is as written, e.g. `?Person`, or from `@param`.
   */
  constructor(
    private readonly source: PhpSource,
    private readonly start: number,
    private readonly end: number,
    private readonly params: readonly { name: string; type: string | undefined }[]
  ) {}

  /**
   * Closures return for themselves, so their contents are blanked here.
   *
   * @returns {string} The code of the body.  Offset 0 is `start` in the file.
   */
  private get local(): string {
    return (this.masked ??= withoutNested(this.source.code.slice(this.start, this.end)));
  }

  /**
   * Variables with an inline `@var`, which says what the code can't.
   *
   * @returns {Map<string, PhpExpr>} The declared type of each, by name.
   */
  private get annotated(): Map<string, PhpExpr> {
    if (!this.annotations) {
      this.annotations = new Map();
      // Comments are blanked in `code` and `text`, so read the original.
      const body = this.source.content.slice(this.start, this.end);
      // `@var Post $post`.  Group 1 is the type, with any `<...>`, and group 2 the name.
      for (const m of body.matchAll(/\/\*\*?\s*@var\s+([^\s$*]+(?:<[^>\n]*>)?)\s+\$(\w+)/g)) {
        this.annotations.set(m[2], this.declared(this.source.names.annotation(m[1])));
      }
    }
    return this.annotations;
  }

  /**
   * What each `return` gives.
   *
   * @returns {PhpExpr[]} One expression for each, or none for a method without a
   *   `return`.
   */
  returns(): PhpExpr[] {
    // A generator gives its items one by one, which is not followed here.
    if (/\byield\b/.test(this.local)) {
      return [UNKNOWN];
    }
    // The lookbehind skips `$return`, `->return` and `::return`.
    return [...this.local.matchAll(/(?<![\w$>:])return\b/g)].map((m) => {
      const from = this.start + m.index + m[0].length;
      const to = this.endOfExpression(from);
      // A bare `return;` has nothing up to the semicolon.
      return this.source.text.slice(from, to).trim() ? this.read(from, to) : NOTHING;
    });
  }

  /**
   * The object that a call is made on.
   *
   * @param {number} arrow - Offset of the `->` of the call.
   * @returns {PhpExpr} Everything to the left of it that belongs to the same chain.
   */
  receiver(arrow: number): PhpExpr {
    return this.read(chainStart(this.source.code, arrow, this.start), arrow);
  }

  /**
   * Parse the expression between two offsets of the file.
   *
   * @param {number} start - Offset of its first character.
   * @param {number} end - Offset just past its last.
   * @returns {PhpExpr} The expression; `unknown` when it is not understood.
   */
  read(start: number, end: number): PhpExpr {
    return this.parse(this.tokens(start, end));
  }

  /* ── statements ────────────────────────────────────────────────────────── */

  /**
   * What a variable may hold at offset `at`.
   *
   * Goes back through its assignments and stops at the first that always runs. One
   * inside an `if` may be skipped, so those before it count too.  Without a certain
   * assignment, it may still be the parameter it started as.
   *
   * @param {string} name - The variable, without its `$`.
   * @param {number} at - Offset where it is read.
   * @returns {PhpExpr} One value, or `either` of several, with what was added to it
   *   since.
   */
  private variable(name: string, at: number): PhpExpr {
    // An inline `@var` settles it.
    const annotated = this.annotated.get(name);
    if (annotated) {
      return annotated;
    }
    const options: PhpExpr[] = [];
    // Offset of the assignment that certainly ran; -1 while there is none.
    let since = -1;
    const before = this.assignments().filter((a) => a.name === name && a.end <= at);
    for (const assignment of before.reverse()) {
      options.push(assignment.read());
      if (at <= assignment.certainUntil) {
        since = assignment.end;
        break;
      }
    }
    // It may also still have the value it came with.
    if (since === -1) {
      const param = this.params.find((p) => p.name === name);
      if (param || options.length === 0) {
        options.push(param ? this.declared(param.type) : UNKNOWN);
      }
    }
    const value: PhpExpr = options.length === 1 ? options[0] : { kind: 'either', options };
    // Additions before the last certain assignment were overwritten by it.
    const entries = this.writes()
      .filter((w) => w.name === name && w.end <= at && w.end > since)
      .map((w) => w.entry());
    return entries.length > 0 ? { kind: 'filled', of: value, entries } : value;
  }

  /**
   * Every assignment in the body, in order.  Values are only parsed when needed.
   *
   * @returns {Assignment[]} The assignments, kept for the next call.
   */
  private assignments(): Assignment[] {
    if (this.assigned) {
      return this.assigned;
    }
    // Stored before it is filled, as reading a value may ask for the list again.
    const found: Assignment[] = (this.assigned = []);
    const blocks = blocksOf(this.local);
    /**
     * Record an assignment.
     *
     * @param {RegExpMatchArray} m - Where it was found in `local`.
     * @param {string} name - The variable.
     * @param {number} end - Offset where the assignment is complete.
     * @param {() => PhpExpr} read - Parses the value.
     * @returns {void} Nothing.
     */
    const add = (m: RegExpMatchArray, name: string, end: number, read: () => PhpExpr): void => {
      const before = this.local.slice(0, m.index);
      // In `if ($a = foo())` or `$b && $a = 1` it may not run, so it has to be a
      // statement by itself to be certain.
      const isStatement = /[;{}]\s*$/.test(before);
      // The innermost block around it: outside that, it may have been skipped.
      const block = blocks.filter(([from, to]) => from < m.index! && m.index! < to).pop();
      let value: PhpExpr | undefined;
      found.push({
        name,
        end,
        certainUntil: isStatement && block ? this.start + block[1] : -1,
        /**
         * Parse the value once, however often it is asked for.
         *
         * @returns {PhpExpr} The assigned expression.
         */
        read: () => (value ??= read()),
      });
    };
    // `$name =` and `$name ??=`, but not `==`, `=>`, `$object->name =` or `$$name =`.
    // Group 1 is the name.
    for (const m of this.local.matchAll(/(?<![>:$]\s*)\$(\w+)\s*(?:\?\?)?=(?![=>])/g)) {
      const from = this.start + m.index + m[0].length;
      const to = this.endOfExpression(from);
      add(m, m[1], to, () => this.read(from, to));
    }
    // `foreach ($posts as $post)` assigns to `$post`.
    for (const m of this.local.matchAll(/\bforeach\s*\(/g)) {
      const open = this.start + m.index + m[0].length - 1;
      const close = matchBracket(this.source.code, open);
      // Group 1 is what is looped over and group 2 the item.  A `$key =>` is skipped.
      const loop = /^([\s\S]*)\sas\s+(?:[^=]*=>\s*)?&?\s*\$(\w+)\s*$/.exec(this.source.code.slice(open + 1, close));
      if (loop) {
        // Inside its block the loop variable is always the item.
        const body = this.source.code.indexOf('{', close);
        // `{` must come right after the `)`; a loop without braces has no block.
        const until = /^\)\s*$/.test(this.source.code.slice(close, body)) ? matchBracket(this.source.code, body) : -1;
        add(m, loop[2], close, () => ({ kind: 'item', of: this.read(open + 1, open + 1 + loop[1].length) }));
        found[found.length - 1].certainUntil = until;
      }
    }
    return found.sort((a, b) => a.end - b.end);
  }

  /**
   * `$data['Title'] = …`, `$items[] = …`, `$list->push(…)` and `$data->Title = …`.
   *
   * @returns {Write[]} The additions, kept for the next call.
   */
  private writes(): Write[] {
    if (this.written) {
      return this.written;
    }
    const found: Write[] = (this.written = []);
    const { code, text } = this.source;
    /**
     * Record something added to a variable.
     *
     * @param {string} name - The variable.
     * @param {number} at - Offset to report as its position.
     * @param {string | null} key - Its key, or null when there is none or it is not
     *   known.
     * @param {boolean} isKeyed - Whether it has a key at all.
     * @param {number} from - Offset where the value starts.
     * @param {number} to - Offset where it ends.
     * @returns {void} Nothing.
     */
    const add = (name: string, at: number, key: string | null, isKeyed: boolean, from: number, to: number): void => {
      let entry: ArrayEntry | undefined;
      found.push({
        name,
        end: to,
        /**
         * Parse the value once, however often it is asked for.
         *
         * @returns {ArrayEntry} What was added.
         */
        entry: () =>
          (entry ??= { key, isKeyed, isSpread: false, value: this.read(from, to), ...this.source.position(at) }),
      });
    };
    // Assignments to a part.  Group 1 is the variable, group 2 what is in `[ ]`, and
    // group 3 the property after `->`.
    for (const m of this.local.matchAll(/(?<![>:$]\s*)\$(\w+)\s*(?:\[([^[\]]*)\]|->\s*(\w+))\s*=(?![=>])/g)) {
      const from = this.start + m.index + m[0].length;
      // Strings are blanked in `local`, so read the key from the file's text.
      const inside = this.start + m.index + m[0].indexOf('[') + 1;
      const key = m[3] ?? /^\s*(['"])(\w+)\1\s*$/.exec(text.slice(inside, inside + (m[2]?.length ?? 0)))?.[2] ?? null;
      // Point at the name itself, past the quote of a string key.
      const at = m[3] ? this.start + m.index + m[0].lastIndexOf(m[3]) : inside + (key ? 1 : 0);
      const isKeyed = m[3] !== undefined || text.slice(inside, inside + m[2].length).trim() !== '';
      add(m[1], at, key, isKeyed, from, this.endOfExpression(from));
    }
    // Methods that add an item to a list.  Group 1 is the variable.
    for (const m of this.local.matchAll(/(?<![>:$]\s*)\$(\w+)\s*->\s*(?:push|add|unshift)\s*\(/g)) {
      const from = this.start + m.index + m[0].length;
      add(m[1], from, null, false, from, matchBracket(code, from - 1));
    }
    return found;
  }

  /**
   * The offset of the `;`, `,` or closing bracket that ends an expression.
   *
   * @param {number} from - Offset where the expression starts.
   * @returns {number} That offset, or the end of the body.
   */
  private endOfExpression(from: number): number {
    const { code } = this.source;
    for (let i = from; i < this.end; i += 1) {
      if (';,)]}'.includes(code[i])) {
        return i;
      }
      // Whatever is in brackets belongs to the expression.
      if ('([{'.includes(code[i])) {
        i = matchBracket(code, i);
      }
    }
    return this.end;
  }

  /**
   * A type written in PHP or a docblock, as an expression.
   *
   * @param {string | undefined} raw - The type as written, if any.
   * @returns {PhpExpr} A class or list, a plain type, or `unknown`.
   */
  private declared(raw: string | undefined): PhpExpr {
    const type = this.source.names.type(raw);
    // `?string` and `string|null` are both `string`.
    const scalar = SCALARS[(raw ?? '').replace(/^\?|\|null$/g, '').toLowerCase()];
    return type ? { kind: 'type', type } : scalar ? { kind: 'scalar', name: scalar } : UNKNOWN;
  }

  /* ── expressions ───────────────────────────────────────────────────────── */

  /**
   * Tokens at the top level; whatever is in brackets is one token.
   *
   * @param {number} start - Offset to start from.
   * @param {number} end - Offset to stop at.
   * @returns {Token[]} The tokens, without spaces or comments.
   */
  private tokens(start: number, end: number): Token[] {
    const { code, text } = this.source;
    const out: Token[] = [];
    for (let i = start; i < end; ) {
      if (/\s/.test(text[i])) {
        i += 1;
        continue;
      }
      // Blank in `code` but not in `text`: this is where a string starts.
      const isString = /\s/.test(code[i]);
      // Brackets become one token, to be read on their own if needed.
      if (!isString && '([{'.includes(code[i])) {
        const close = Math.min(matchBracket(code, i) + 1, end);
        out.push({ text: code[i], kind: 'group', start: i, end: close });
        i = close;
        continue;
      }
      // Otherwise take one string or one piece of code.
      const re = isString ? STRING_RE : CODE_RE;
      re.lastIndex = i;
      const found = re.exec(isString ? text : code)?.[0] ?? text[i];
      out.push({ text: found, kind: isString ? 'string' : 'code', start: i, end: i + found.length });
      i += found.length;
    }
    return out;
  }

  /**
   * Loosest operators first, so what is left at the end is a single value.
   *
   * @param {Token[]} tokens - The tokens of one expression.
   * @returns {PhpExpr} The expression; `unknown` when it is not understood.
   */
  private parse(tokens: Token[]): PhpExpr {
    /**
     * Find an operator at the top level.
     *
     * @param {string[]} wanted - The operators, in lower case.
     * @returns {number} Index of the first token that is one of them, or -1.
     */
    const find = (...wanted: string[]): number =>
      tokens.findIndex((t) => t.kind === 'code' && wanted.includes(t.text.toLowerCase()));
    const first = tokens[0];
    if (!first) {
      return UNKNOWN;
    }
    // Closures, `match` and `include` are not followed.  `static::` is a class, though.
    if (first.kind === 'code' && /^(?:fn|function|match|static|include|require)$/i.test(first.text) && tokens[1]?.text !== '::') {
      return UNKNOWN;
    }
    // `$a ?? throw …` never gives the right-hand side.
    if (first.text.toLowerCase() === 'throw') {
      return NOTHING;
    }
    // `$a = $b` gives `$b`.
    const assign = find('=', '??=');
    if (assign > 0) {
      return this.parse(tokens.slice(assign + 1));
    }
    // `$a ? $b : $c`, where the short form `$a ?: $c` gives `$a` itself.
    const question = find('?');
    if (question > 0) {
      const colon = tokens.findIndex((t, i) => i > question && t.kind === 'code' && t.text === ':');
      const yes = colon === question + 1 ? tokens.slice(0, question) : tokens.slice(question + 1, colon);
      return { kind: 'either', options: [this.parse(yes), this.parse(tokens.slice(colon + 1))] };
    }
    // `$a ?? $b` gives either side.
    const fallback = find('??');
    if (fallback > 0) {
      return {
        kind: 'either',
        options: [this.parse(tokens.slice(0, fallback)), this.parse(tokens.slice(fallback + 1))],
      };
    }
    // `!$a`, `$a > $b` and `$a && $b` are true or false.
    if (first.text === '!' || find(...COMPARISONS) !== -1) {
      return BOOL;
    }
    // Joining always makes a string, whatever the parts are.
    if (find('.') > 0) {
      return STRING;
    }
    // Sums, which may also be arrays joined with `+`.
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
    // `-$a`, `@foo()` and `&$a` keep the type of what follows.
    if (first.kind === 'code' && /^[-+@&]$/.test(first.text)) {
      return this.parse(tokens.slice(1));
    }
    // `(int) $a`.  Group 1 is the type.
    const cast =
      first.text === '(' && tokens.length > 1 && /^\(\s*(\w+)\s*\)$/.exec(this.source.code.slice(first.start, first.end));
    if (cast && SCALARS[cast[1].toLowerCase()]) {
      return { kind: 'scalar', name: SCALARS[cast[1].toLowerCase()] };
    }
    // A clone has the type of the original.  All else is a value or a chain of calls.
    return first.text.toLowerCase() === 'clone' ? this.parse(tokens.slice(1)) : this.chain(tokens);
  }

  /**
   * `$this->Author()->Posts()`, `Post::get()->first()`, `new Foo(…)`.
   *
   * @param {Token[]} tokens - The tokens of the whole chain.
   * @returns {PhpExpr} The last link, which refers to the ones before it.
   */
  private chain(tokens: Token[]): PhpExpr {
    let [value, i] = this.primary(tokens);
    while (i < tokens.length) {
      const [link, name, group] = [tokens[i], tokens[i + 1], tokens[i + 2]];
      // `$list[0]` is an item, but `$data['Title']` could be anything.
      if (link.kind === 'group' && link.text === '[') {
        const isKey = this.tokens(link.start + 1, link.end - 1)[0]?.kind === 'string';
        value = isKey ? UNKNOWN : { kind: 'item', of: value };
        i += 1;
        continue;
      }
      // A link is `->`, `?->` or `::`, followed by a plain name.
      if (!/^(?:\?->|->|::)$/.test(link.text) || !/^[A-Za-z_]\w*$/.test(name?.text ?? '')) {
        return UNKNOWN;
      }
      // `->name(…)` takes three tokens and `->name` two.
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

  /**
   * The first value of a chain.
   *
   * @param {Token[]} tokens - The tokens of the whole chain.
   * @returns {[PhpExpr, number]} The value, and how many tokens it takes.
   */
  private primary(tokens: Token[]): [PhpExpr, number] {
    const [first, second, third] = tokens;
    const word = first.text.toLowerCase();
    if (first.kind === 'string') {
      return [STRING, 1];
    }
    // An array, or an expression in parentheses.
    if (first.kind === 'group') {
      return first.text === '['
        ? [this.array(first), 1]
        : [first.text === '(' ? this.read(first.start + 1, first.end - 1) : UNKNOWN, 1];
    }
    // A number.
    if (/^\d/.test(word)) {
      return [{ kind: 'scalar', name: word.includes('.') ? 'float' : 'int' }, 1];
    }
    if (word.startsWith('$')) {
      return [word === '$this' ? { kind: 'this' } : this.variable(first.text.slice(1), first.start), 1];
    }
    if (word === 'new') {
      // `new class { … }` and `new $name` don't say which class it is.
      const isNamed = second && /^[A-Za-z_\\][\w\\]*$/.test(second.text) && second.text.toLowerCase() !== 'class';
      const hasArgs = third?.kind === 'group' && third.text === '(';
      return isNamed
        ? [{ kind: 'new', name: this.className(second.text), args: hasArgs ? this.args(third) : [] }, hasArgs ? 3 : 2]
        : [UNKNOWN, tokens.length];
    }
    // `Foo::bar()`: only `Foo` is read here, and `chain` does the rest.
    if (second?.text === '::') {
      return [{ kind: 'class', name: this.className(first.text) }, 1];
    }
    // `foo(…)`, which may be written `\foo(…)`.
    if (second?.kind === 'group' && second.text === '(') {
      return [this.call(word.replace(/^\\/, ''), second), 2];
    }
    if (word === 'null') {
      return [NOTHING, 1];
    }
    // What is left is a constant, and only these two are known.
    return [/^(?:true|false)$/.test(word) ? { ...BOOL, isFalse: word === 'false' } as PhpExpr : UNKNOWN, 1];
  }

  /**
   * A call to a plain function.
   *
   * @param {string} name - The function, in lower case.
   * @param {Token} group - The parentheses after it.
   * @returns {PhpExpr} What it gives; `unknown` for functions not listed here.
   */
  private call(name: string, group: Token): PhpExpr {
    if (name === 'array') {
      return this.array(group);
    }
    if (name === 'array_merge') {
      return { kind: 'merged', parts: this.args(group) };
    }
    // `compact('title', 'posts')` makes an array of the variables with those names.
    if (name === 'compact') {
      const entries = this.tokens(group.start + 1, group.end - 1)
        .filter((t) => t.kind === 'string')
        .map((t) => this.entry(t.text.slice(1, -1), t.start + 1, this.variable(t.text.slice(1, -1), t.start)));
      return { kind: 'array', entries };
    }
    // `singleton(Foo::class)` gives a `Foo`.
    if (name === 'singleton') {
      const [cls] = this.args(group);
      return cls?.kind === 'class' ? { kind: 'new', name: cls.name, args: [] } : UNKNOWN;
    }
    const known = FUNCTIONS.find(([re]) => re.test(name));
    return known ? { kind: 'scalar', name: known[1] } : UNKNOWN;
  }

  /**
   * The arguments of a call.
   *
   * @param {Token} group - The parentheses.
   * @returns {PhpExpr[]} One expression for each.
   */
  private args(group: Token): PhpExpr[] {
    return this.partsOf(group).map(([from, to]) => this.read(from, to));
  }

  /**
   * The array in `[ … ]` or `array( … )`.
   *
   * @param {Token} group - The brackets.
   * @returns {PhpExpr} The array with its entries.
   */
  private array(group: Token): PhpExpr {
    const entries = this.partsOf(group).map(([from, to]): ArrayEntry => {
      const tokens = this.tokens(from, to);
      const arrow = tokens.findIndex((t) => t.kind === 'code' && t.text === '=>');
      // No `=>`: a plain item, or `...$other`.
      if (arrow === -1) {
        const isSpread = tokens[0].text === '...';
        const value = this.parse(isSpread ? tokens.slice(1) : tokens);
        return { key: null, isKeyed: false, isSpread, value, ...this.source.position(tokens[0].start) };
      }
      // Only a key that is one plain string is known before the code runs.
      const key = arrow === 1 && tokens[0].kind === 'string' ? tokens[0].text.slice(1, -1) : '';
      const value = this.parse(tokens.slice(arrow + 1));
      // And only one that a template could use as a name is worth keeping.
      return this.entry(/^[A-Za-z_]\w*$/.test(key) ? key : null, tokens[0].start + 1, value);
    });
    return { kind: 'array', entries };
  }

  /**
   * An entry that has a key.
   *
   * @param {string | null} key - The key, or null when it is not known.
   * @param {number} at - Offset of the key, past its quote.
   * @param {PhpExpr} value - The value.
   * @returns {ArrayEntry} The entry with its position.
   */
  private entry(key: string | null, at: number, value: PhpExpr): ArrayEntry {
    return { key, isKeyed: true, isSpread: false, value, ...this.source.position(at) };
  }

  /**
   * Offsets of the items between a pair of brackets.
   *
   * @param {Token} group - The brackets.
   * @returns {[number, number][]} `[start, end]` of each item that has more than space in
   *   it.
   */
  private partsOf(group: Token): [number, number][] {
    const { code, text } = this.source;
    return splitTopLevel(code, group.start + 1, group.end - 1).filter((part) => text.slice(...part).trim());
  }

  /**
   * `self` is treated as `static`, so it stands for the class being asked about.
   *
   * @param {string} name - The class as written.
   * @returns {string} Its full name, `static` or `parent`.
   */
  private className(name: string): string {
    const word = name.toLowerCase();
    return word === 'static' || word === 'self' ? 'static' : word === 'parent' ? word : this.source.names.resolve(name);
  }
}

/**
 * Blank the bodies of closures and anonymous classes, which return for themselves.
 *
 * @param {string} code - The code of a method.
 * @returns {string} Code of the same length.
 */
function withoutNested(code: string): string {
  let out = code;
  // From `function (` or `new class` up to the `{` of the body.
  for (const m of code.matchAll(/\bfunction\s*&?\s*\([^{;]*\{|\bnew\s+class\b[^{;]*\{/g)) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    // Line breaks stay, and so does every offset.
    out = out.slice(0, open + 1) + out.slice(open + 1, close).replace(/[^\n]/g, ' ') + out.slice(close);
  }
  return out;
}

/**
 * Every `{ }` in some code.
 *
 * @param {string} code - The code, with comments and strings blanked.
 * @returns {[number, number][]} `[start, end]` of each, outermost first.
 */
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

/**
 * Where the chain that ends at `end` begins, reading backwards.
 *
 * @param {string} code - The code of the file.
 * @param {number} end - Offset just past the chain.
 * @param {number} limit - Offset not to go beyond, the start of the body.
 * @returns {number} Offset of its first character.
 */
function chainStart(code: string, end: number, limit: number): number {
  let i = end;
  // A chain is names and links in turn: `$this`, `->`, `Author()`, `->`, and so on.
  let expectsLink = false;
  while (i > limit) {
    const before = code.slice(limit, i).trimEnd();
    const last = limit + before.length - 1;
    // After a name, only a link means that the chain goes on.
    if (expectsLink) {
      const link = /(?:\?->|->|::)$/.exec(before)?.[0];
      if (!link) {
        break;
      }
      i = last + 1 - link.length;
      expectsLink = false;
      continue;
    }
    // Skip the arguments or index after a name, as in `foo(…)[0]`.
    let at = last + 1;
    while (at > limit && ')]'.includes(code[at - 1])) {
      at = openingBracket(code, at - 1, limit);
      while (at > limit && /\s/.test(code[at - 1])) {
        at -= 1;
      }
    }
    // Then the name itself.  Looking back 200 characters is enough for one.
    const word = /\$?[\w\\]+$/.exec(code.slice(Math.max(limit, at - 200), at))?.[0] ?? '';
    // `return (…)->x()`: the keyword is not part of the chain.
    i = /^(?:return|echo|print|and|or|if|while)$/i.test(word) ? at : at - word.length;
    expectsLink = true;
  }
  return i;
}

/**
 * Offset of the bracket that `close` closes, reading backwards.
 *
 * @param {string} code - The code of the file.
 * @param {number} close - Offset of the closing bracket.
 * @param {number} limit - Offset not to go beyond.
 * @returns {number} That offset, or `limit` when there is none.
 */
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
