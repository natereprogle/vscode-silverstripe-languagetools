/**
 * typeInference.ts
 *
 * Works out what a PHP method returns from its code, and what `customise()`
 * gives a template, for when nothing declares it.
 *
 * `phpExpressions.ts` turned each method into small trees; here they are
 * followed through the indexed classes.  A type is only given when every
 * `return` is understood: a half-known one would make rules such as SS_H002
 * report names that exist.
 */

import { findMember, type PhpIndex } from './phpIndex';
import type { ArrayEntry, PhpExpr } from './phpExpressions';
import type { PhpClass, PhpMember, TypeRef } from './phpParser';

export interface Inferred {
  classes: string[];
  list: boolean;
  /** For values that are not objects, e.g. `string`. */
  label?: string;
  /** A list with nothing in it yet, as opposed to one of unknown items. */
  isEmpty?: boolean;
}

/** A variable that a class gives to a template. */
export interface TemplateDatum {
  name: string;
  /** Null when unknown. */
  type: Inferred | null;
  /** Where PHP names it. */
  filePath: string;
  line: number;
  character: number;
  /** The method that gives it, e.g. `PageController::results()`. */
  source: string;
  /**
   * Whether it hides a member with the same name.  False when the template may
   * also be rendered without it, so that the member is the likelier meaning.
   */
  hidesMember: boolean;
}

interface Context {
  /** The class `$this` is. */
  self: string;
  /** The class the code is in, which may be a parent or trait of `self`. */
  owner: string;
  filePath: string;
  known: Map<PhpExpr, Inferred | null>;
}

const DATA_OBJECT = 'SilverStripe\\ORM\\DataObject';
/** Says nothing, like `return null`. */
const NOTHING: Inferred = { classes: [], list: false };
const MAX_DEPTH = 20;

const SAME_LIST =
  /^(?:filter\w*|exclude\w*|sort|limit|where\w*|reverse|(?:inner|left|right)Join|distinct|subtract|shuffle|addFilter|alterDataQuery|setDataQuery\w*|toArray|getIterator|getList|setPage\w+|setCurrentPage|setLimitItems)$/i;
const LIST_ITEM = /^(?:first|last|find|byID|offsetGet|pop|shift)$/i;
/** What PHP reads from a database field, which is not the field object. */
const RAW_FIELDS: [RegExp, string][] = [
  [/^DB(?:Varchar|Text|HTML\w+|Enum|MultiEnum|Date|Datetime|Time|String|Locale|ClassName\w*)$/, 'string'],
  [/^DB(?:Int|BigInt|PrimaryKey|ForeignKey|Year)$/, 'int'],
  [/^DB(?:Float|Double|Decimal|Currency|Percentage)$/, 'float'],
  [/^DBBoolean$/, 'bool'],
];

export class TypeInference {
  private readonly returned = new Map<string, Inferred | null>();
  private readonly given = new Map<string, TemplateDatum[]>();
  private revision = -1;
  /** Methods being worked out, to notice when one calls itself. */
  private readonly open: string[] = [];
  /** The outermost of `open` that a result in progress depends on. */
  private lowest = Infinity;

  constructor(private readonly php: PhpIndex) {}

  /** What a method gives, or null when that can't be told for certain. */
  returnType(member: PhpMember, self: string): Inferred | null {
    const found = member.returns ? this.fromReturns(member, self) : null;
    return found === null || isNothing(found) ? null : found;
  }

  /** What these classes give to a template through `customise()` and the like. */
  templateData(classes: readonly string[], template: string): TemplateDatum[] {
    this.forgetIfChanged();
    const key = [template, ...classes].join('>');
    let data = this.given.get(key);
    if (!data) {
      data = this.findTemplateData(classes, template);
      this.given.set(key, data);
    }
    return data;
  }

  private forgetIfChanged(): void {
    if (this.revision !== this.php.revision) {
      this.returned.clear();
      this.given.clear();
      this.revision = this.php.revision;
    }
  }

  private findTemplateData(classes: readonly string[], template: string): TemplateDatum[] {
    const found = new Map<string, TemplateDatum & { types: (Inferred | null)[] }>();
    const action = /_([^_/]+)$/.exec(template)?.[1].toLowerCase();

    const collect = (expressions: readonly PhpExpr[], context: Context, method: string, hidesMember: boolean): void => {
      const seen = new Set<PhpExpr>();
      for (const { entry, context: at } of expressions.flatMap((e) => this.entriesOf(e, context, seen))) {
        const type = this.evaluate(entry.value, at);
        const known = found.get(entry.key!);
        if (known) {
          known.types.push(type);
          known.hidesMember ||= hidesMember;
          continue;
        }
        found.set(entry.key!, {
          name: entry.key!,
          type: null,
          types: [type],
          filePath: at.filePath,
          line: entry.line,
          character: entry.character,
          source: `${shortNameOf(context.owner)}::${method}()`,
          hidesMember,
        });
      }
    };

    const done = new Set<PhpClass>();
    const actionNames = new Set<string>();
    for (const self of classes) {
      const composed = this.php.composedOf(self);
      for (const cls of composed) {
        if (done.has(cls)) {
          continue;
        }
        done.add(cls);
        for (const { templates, data, method } of cls.renders) {
          const isNamed = templates.includes(template);
          // The framework has many of these, for templates of its own.
          const isUnnamed = templates.length === 0 && !cls.fqcn.startsWith('SilverStripe\\');
          if (isNamed || (isUnnamed && isOwn(data[0]))) {
            collect(data, contextOf(self, cls), method, isNamed);
          }
        }
      }
      // An action returns its data, and SilverStripe picks the template.
      const actions = new Set(['index', ...composed.flatMap((c) => c.actions)]);
      for (const name of actions) {
        actionNames.add(name.toLowerCase());
        const method = action && action !== name.toLowerCase() ? undefined : this.php.method(self, name);
        if (method?.returns) {
          const context = { self, owner: method.owner, filePath: method.filePath, known: new Map() };
          collect(method.returns, context, method.name, action !== undefined);
        }
      }
    }
    return [...found.values()].map(({ types, ...datum }) => {
      const type = types.length > 1 ? combineOrMixed(types) : types[0];
      // An action `results()` that gives `Results` does not mean itself.
      const hidesMember = datum.hidesMember || actionNames.has(datum.name.toLowerCase());
      return { ...datum, hidesMember, type: type && !isNothing(type) ? type : null };
    });
  }

  /** Named entries of whatever array or `ArrayData` an expression stands for. */
  private entriesOf(expr: PhpExpr | undefined, context: Context, seen: Set<PhpExpr>): { entry: ArrayEntry; context: Context }[] {
    if (!expr || seen.has(expr)) {
      return [];
    }
    seen.add(expr);
    const follow = (next: PhpExpr | undefined, at = context) => this.entriesOf(next, at, seen);
    switch (expr.kind) {
      case 'array':
      case 'filled':
        return [
          ...(expr.kind === 'filled' ? follow(expr.of) : []),
          ...expr.entries.flatMap((entry) =>
            entry.isSpread ? follow(entry.value) : entry.key !== null ? [{ entry, context }] : []
          ),
        ];
      case 'either':
        return expr.options.flatMap((e) => follow(e));
      case 'merged':
        return expr.parts.flatMap((e) => follow(e));
      case 'new':
        return isArrayData(expr.name) ? follow(expr.args[0]) : [];
      case 'member': {
        const { on, name, args } = expr;
        if (name === 'customise') {
          return [...follow(on), ...follow(args[0])];
        }
        if (on.kind === 'class' && name === 'create') {
          return isArrayData(on.name) ? follow(args[0]) : [];
        }
        // A helper such as `$this->templateData()`.
        const isOwnMethod = expr.isCall && (on.kind === 'this' || (on.kind === 'class' && on.name === 'static'));
        const helper = isOwnMethod ? this.php.method(context.self, name) : undefined;
        const at = helper && { self: context.self, owner: helper.owner, filePath: helper.filePath, known: new Map() };
        return helper?.returns?.flatMap((e) => follow(e, at)) ?? [];
      }
      default:
        return [];
    }
  }

  private fromReturns(member: PhpMember, self: string): Inferred | null {
    this.forgetIfChanged();
    const key = `${self}>${member.owner}::${member.name}`.toLowerCase();
    const known = this.returned.get(key);
    if (known !== undefined) {
      return known;
    }
    const at = this.open.indexOf(key);
    if (at !== -1) {
      // It calls itself, which adds nothing to its other returns.
      this.lowest = Math.min(this.lowest, at);
      return NOTHING;
    }
    if (this.open.length >= MAX_DEPTH) {
      this.lowest = 0;
      return null;
    }
    const depth = this.open.push(key) - 1;
    try {
      const context = { self, owner: member.owner, filePath: member.filePath, known: new Map() };
      const result = combine(member.returns!.map((e) => this.evaluate(e, context)));
      // Until the method it depends on is finished too, this may be incomplete.
      if (this.lowest >= depth) {
        this.returned.set(key, result);
        this.lowest = Infinity;
      }
      return result;
    } finally {
      this.open.pop();
    }
  }

  private evaluate(expr: PhpExpr, context: Context): Inferred | null {
    let result = context.known.get(expr);
    if (result === undefined) {
      result = this.work(expr, context);
      context.known.set(expr, result);
    }
    return result;
  }

  private work(expr: PhpExpr, context: Context): Inferred | null {
    const evaluate = (e: PhpExpr): Inferred | null => this.evaluate(e, context);
    switch (expr.kind) {
      case 'unknown':
      case 'class':
        return null;
      case 'nothing':
        return NOTHING;
      case 'scalar':
        return { ...NOTHING, label: expr.isFalse ? 'false' : expr.name };
      case 'type':
        return this.declared(expr.type, [context.self]);
      case 'this':
        return { classes: [context.self], list: false };
      case 'new':
        return this.construct(this.className(expr.name, context), expr.args, context);
      case 'item': {
        const list = evaluate(expr.of);
        return list?.list ? itemOf(list) : null;
      }
      case 'array':
        return expr.entries.some((e) => e.isKeyed || e.isSpread)
          ? { ...NOTHING, label: 'array' }
          : listOf(expr.entries.map((e) => evaluate(e.value)));
      case 'filled': {
        const base = evaluate(expr.of);
        return base?.isEmpty
          ? expr.entries.some((e) => e.isKeyed)
            ? { ...NOTHING, label: 'array' }
            : listOf(expr.entries.map((e) => evaluate(e.value)))
          : base;
      }
      case 'either':
        return combine(expr.options.map(evaluate));
      case 'merged': {
        const labels = expr.parts.map((p) => evaluate(p)?.label);
        return labels.every((l) => l === 'int' || l === 'float')
          ? { ...NOTHING, label: labels.includes('float') ? 'float' : 'int' }
          : labels.every((l) => l === 'array')
            ? { ...NOTHING, label: 'array' }
            : null;
      }
      case 'member':
        return this.member(expr, context);
    }
  }

  private member(expr: PhpExpr & { kind: 'member' }, context: Context): Inferred | null {
    const { on, name, args, isCall } = expr;
    if (on.kind === 'class') {
      return this.staticCall(on.name, name, args, context);
    }
    // `Injector::inst()->get(Mailer::class)`
    if (on.kind === 'member' && on.on.kind === 'class' && /(?:^|\\)Injector$/.test(on.on.name)) {
      const [cls] = args;
      return /^(?:get|create)$/.test(name) && cls?.kind === 'class'
        ? this.construct(this.className(cls.name, context), args.slice(1), context)
        : null;
    }
    // In an extension or trait, `$this->owner` is the object it was added to.
    if (on.kind === 'this' && name === (isCall ? 'getOwner' : 'owner') && context.owner !== context.self) {
      return { classes: [context.self], list: false };
    }
    const target = this.evaluate(on, context);
    if (!target) {
      return null;
    }
    if (name === 'customise') {
      return target; // It still has everything the object had.
    }
    if (target.list) {
      return LIST_ITEM.test(name)
        ? itemOf(target)
        : SAME_LIST.test(name)
          ? target
          : /^(?:count|TotalItems)$/i.test(name)
            ? { ...NOTHING, label: 'int' }
            : /^exists$/i.test(name)
              ? { ...NOTHING, label: 'bool' }
              : null;
    }
    return target.classes.length > 0 ? combine(target.classes.map((c) => this.read(c, name, isCall))) : null;
  }

  private staticCall(on: string, name: string, args: PhpExpr[], context: Context): Inferred | null {
    if (on === 'parent') {
      const parent = this.php.get(context.owner)?.parent;
      const method = parent ? this.php.method(parent, name) : undefined;
      return method ? this.valueOf(method, context.self) : null;
    }
    const cls = this.className(on, context);
    const method = this.php.method(cls, name);
    const isProjects = method !== undefined && !method.owner.startsWith('SilverStripe\\');
    const isStatic = !method?.type?.name || method.type.name === 'static';
    if (!isProjects && isStatic && /^(?:create|singleton)$/.test(name)) {
      return this.construct(cls, args, context);
    }
    // `DataObject::get(Post::class)` is the long way to write `Post::get()`.
    const isGeneral = cls === DATA_OBJECT || /(?:^|\\)Versioned$/.test(cls);
    const record = isGeneral
      ? args[0]?.kind === 'class' ? this.className(args[0].name, context) : null
      : this.isDataObject(cls) ? cls : null;
    if (!isProjects && record) {
      if (/^(?:get|get_by_stage)$/.test(name)) {
        return { classes: [record], list: true };
      }
      if (/^(?:get_by_id|get_one|get_one_by_stage)$/.test(name)) {
        return { classes: [record], list: false };
      }
    }
    return method && !isGeneral ? this.valueOf(method, cls) : null;
  }

  private construct(cls: string, args: PhpExpr[], context: Context): Inferred {
    if (!this.isList(cls)) {
      return { classes: [cls], list: false };
    }
    if (args.length === 0) {
      return { classes: [], list: true, isEmpty: true };
    }
    // `PaginatedList::create($posts, $request)` holds what `$posts` does.
    const items = this.evaluate(args[0], context);
    return items?.list ? items : { classes: [], list: true };
  }

  /** What PHP gets for `$object->name`, which for fields is the plain value. */
  private read(cls: string, name: string, isCall: boolean): Inferred | null {
    const members = this.php.members(cls);
    const member = isCall
      ? (this.php.method(cls, name) ??
        members.find((m) => m.kind === 'relation' && m.name.toLowerCase() === name.toLowerCase()))
      : findMember(members, name);
    if (member?.kind === 'db') {
      const field = shortNameOf(member.type?.name ?? '');
      const raw = RAW_FIELDS.find(([re]) => re.test(field))?.[1];
      return raw ? { ...NOTHING, label: raw } : null;
    }
    return member && member.kind !== 'casting' ? this.valueOf(member, cls) : null;
  }

  private valueOf(member: PhpMember, self: string): Inferred | null {
    const { type, detail } = member;
    if (type?.name) {
      return this.declared(type, [self]);
    }
    const inferred = member.returns ? this.fromReturns(member, self) : null;
    if (inferred && !isNothing(inferred)) {
      return inferred;
    }
    if (type) {
      return this.declared(type, [self]);
    }
    const scalar = /^\??(string|int|float|bool|array)(?:\|null)?$/i.exec(detail ?? '')?.[1].toLowerCase();
    return scalar ? { ...NOTHING, label: scalar } : inferred;
  }

  private declared({ name, list }: TypeRef, self: string[]): Inferred {
    return { classes: name === 'static' ? self : name ? [name] : [], list };
  }

  private className(name: string, { self, owner }: Context): string {
    return name === 'static' ? self : name === 'parent' ? (this.php.get(owner)?.parent ?? owner) : name;
  }

  private isDataObject(cls: string): boolean {
    return this.php.ancestry(cls).some((c) => c.fqcn === DATA_OBJECT || c.parent === DATA_OBJECT);
  }

  private isList(cls: string): boolean {
    return /List$/.test(cls) && !this.isDataObject(cls);
  }
}

function contextOf(self: string, { fqcn, filePath }: PhpClass): Context {
  return { self, owner: fqcn, filePath, known: new Map() };
}

/** Whether this is `$this`, perhaps customised, rather than some other object. */
function isOwn(expr: PhpExpr): boolean {
  return (
    expr.kind === 'this' ||
    (expr.kind === 'member' && expr.name === 'customise' && isOwn(expr.on)) ||
    (expr.kind === 'either' && expr.options.every(isOwn))
  );
}

function isArrayData(cls: string): boolean {
  return /(?:^|\\)ArrayData$/.test(cls);
}

function isNothing({ classes, list, label }: Inferred): boolean {
  return classes.length === 0 && !list && label === undefined;
}

function itemOf({ classes }: Inferred): Inferred | null {
  return classes.length > 0 ? { classes, list: false } : null;
}

function listOf(items: (Inferred | null)[]): Inferred {
  if (items.length === 0) {
    return { classes: [], list: true, isEmpty: true };
  }
  const item = combine(items);
  return { classes: item && !item.list ? item.classes : [], list: true };
}

/** One type for several possible values.  Null if any is unknown. */
function combine(types: (Inferred | null)[]): Inferred | null {
  const known = types.filter((t): t is Inferred => t !== null);
  if (known.length < types.length) {
    return null;
  }
  // `return $this->Author() ?: false`: only the object is worth describing.
  const objects = known.filter((t) => t.classes.length > 0 || t.list);
  if (objects.length > 0) {
    const { list } = objects[0];
    const filled = objects.filter((t) => !t.isEmpty);
    if (objects.some((t) => t.list !== list)) {
      return null;
    }
    return filled.length === 0
      ? objects[0]
      : {
          classes: filled.some((t) => t.classes.length === 0) ? [] : [...new Set(filled.flatMap((t) => t.classes))],
          list,
        };
  }
  const labels = new Set(known.flatMap((t) => t.label?.split('|') ?? []));
  // `false` next to a string means "none"; alone, it is a bool.
  if (labels.delete('false') && labels.size === 0) {
    labels.add('bool');
  }
  return labels.size > 0 ? { ...NOTHING, label: [...labels].join('|') } : NOTHING;
}

/**
 * For a name given in several places: `mixed` unless they agree.  The classes are
 * kept, so that completion can still offer the members of each.
 */
function combineOrMixed(types: (Inferred | null)[]): Inferred {
  const type = combine(types) ?? NOTHING;
  // `null` and `false` stand for "none", and `[]` for a list of anything.
  const telling = types.filter((t) => !t || !(isNothing(t) || t.label === 'false' || t.isEmpty));
  const isUnknown = telling.some((t) => !t || (t.list && t.classes.length === 0));
  const kinds = new Set(telling.map((t) => t && [t.list, t.label, ...[...t.classes].sort()].join()));
  const hasOther = types.some((t) => t?.isEmpty) && telling.some((t) => t && !t.list);
  return isUnknown || kinds.size > 1 || hasOther ? { ...type, label: 'mixed' } : type;
}

function shortNameOf(fqcn: string): string {
  return fqcn.slice(fqcn.lastIndexOf('\\') + 1);
}
