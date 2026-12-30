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

/** What a PHP expression evaluates to, as far as a template is concerned. */
export interface Inferred {
  /** What the object may be, or the items if it is a list. */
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

/**
 * What the names in an expression refer to.  Differs per class and method, so each gets
 * its own.
 */
interface Context {
  /** The class `$this` is. */
  self: string;
  /** The class the code is in, which may be a parent or trait of `self`. */
  owner: string;
  filePath: string;
  /** Results so far, so that an expression used twice is only worked out once. */
  known: Map<PhpExpr, Inferred | null>;
}

const DATA_OBJECT = 'SilverStripe\\ORM\\DataObject';
/** Says nothing, like `return null`. */
const NOTHING: Inferred = { classes: [], list: false };
/** How many methods may be followed into one another before giving up. */
const MAX_DEPTH = 20;

/** List methods that return a list of the same items. */
const SAME_LIST =
  /^(?:filter\w*|exclude\w*|sort|limit|where\w*|reverse|(?:inner|left|right)Join|distinct|subtract|shuffle|addFilter|alterDataQuery|setDataQuery\w*|toArray|getIterator|getList|setPage\w+|setCurrentPage|setLimitItems)$/i;
/** List methods that return one of the items. */
const LIST_ITEM = /^(?:first|last|find|byID|offsetGet|pop|shift)$/i;
/** What PHP reads from a database field, which is not the field object. */
const RAW_FIELDS: [RegExp, string][] = [
  [/^DB(?:Varchar|Text|HTML\w+|Enum|MultiEnum|Date|Datetime|Time|String|Locale|ClassName\w*)$/, 'string'],
  [/^DB(?:Int|BigInt|PrimaryKey|ForeignKey|Year)$/, 'int'],
  [/^DB(?:Float|Double|Decimal|Currency|Percentage)$/, 'float'],
  [/^DBBoolean$/, 'bool'],
];

/** Answers questions about the types of PHP code from the indexed classes. */
export class TypeInference {
  /**
   * Results of `fromReturns()` and `templateData()`, kept until `revision` goes out of
   * date.
   */
  private readonly returned = new Map<string, Inferred | null>();
  private readonly given = new Map<string, TemplateDatum[]>();
  private revision = -1;
  /** Methods being worked out, to notice when one calls itself. */
  private readonly open: string[] = [];
  /** The outermost of `open` that a result in progress depends on. */
  private lowest = Infinity;

  /**
   * Nothing is worked out until it is asked for.
   *
   * @param {PhpIndex} php - The classes to look things up in.
   */
  constructor(private readonly php: PhpIndex) {}

  /**
   * What a method gives, for when nothing declares it.
   *
   * @param {PhpMember} member - The method.
   * @param {string} self - The class it is called on, which may inherit it.
   * @returns {Inferred | null} The type, or null when that can't be told for certain.
   */
  returnType(member: PhpMember, self: string): Inferred | null {
    const found = member.returns ? this.fromReturns(member, self) : null;
    // A method that only returns null tells nothing about its type.
    return found === null || isNothing(found) ? null : found;
  }

  /**
   * What these classes give to a template through `customise()` and the like.
   *
   * @param {readonly string[]} classes - Full names of the classes that render it.
   * @param {string} template - Name of the template, e.g. `App/Card`.
   * @returns {TemplateDatum[]} One entry for each name.
   */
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

  /**
   * Any edit to PHP may change any result, so all of them are dropped together.
   *
   * @returns {void} Nothing.  The caches are empty afterwards if the index changed.
   */
  private forgetIfChanged(): void {
    if (this.revision !== this.php.revision) {
      this.returned.clear();
      this.given.clear();
      this.revision = this.php.revision;
    }
  }

  /**
   * Collects from two places: `renderWith()` calls, and actions that return data for
   * SilverStripe to render.  A name given in several places gets one entry that combines
   * their types.
   *
   * @param {readonly string[]} classes - Full names of the classes that render it.
   * @param {string} template - Name of the template.
   * @returns {TemplateDatum[]} One entry for each name.
   */
  private findTemplateData(classes: readonly string[], template: string): TemplateDatum[] {
    // `types` gathers a type from each place that gives the name.
    const found = new Map<string, TemplateDatum & { types: (Inferred | null)[] }>();
    // `Page_results` is the template of the action `results`.
    const action = /_([^_/]+)$/.exec(template)?.[1].toLowerCase();

    /**
     * Add the names in some expressions to `found`.
     *
     * @param {readonly PhpExpr[]} expressions - What the code hands over: arrays, or
     *   objects made from them.
     * @param {Context} context - The class whose code it is.
     * @param {string} method - The method it is in, to show to the user.
     * @param {boolean} hidesMember - See {@link TemplateDatum.hidesMember}.
     * @returns {void} Nothing.
     */
    const collect = (expressions: readonly PhpExpr[], context: Context, method: string, hidesMember: boolean): void => {
      const seen = new Set<PhpExpr>();
      for (const { entry, context: at } of expressions.flatMap((e) => this.entriesOf(e, context, seen))) {
        const type = this.evaluate(entry.value, at);
        // Seen before: keep the first position and add this type to the others.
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

    // First source: calls that render a template.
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
          // `renderWith('App/Card')` for this very template.
          const isNamed = templates.includes(template);
          // The framework has many of these, for templates of its own.
          const isUnnamed = templates.length === 0 && !cls.fqcn.startsWith('SilverStripe\\');
          // Without a name, only count what the class renders with its own data.
          if (isNamed || (isUnnamed && isOwn(data[0]))) {
            collect(data, contextOf(self, cls), method, isNamed);
          }
        }
      }
      // An action returns its data, and SilverStripe picks the template.
      const actions = new Set(['index', ...composed.flatMap((c) => c.actions)]);
      for (const name of actions) {
        actionNames.add(name.toLowerCase());
        // `Page_results` only gets the data of `results()`; `Page` may get any action's.
        const method = action && action !== name.toLowerCase() ? undefined : this.php.method(self, name);
        if (method?.returns) {
          const context = { self, owner: method.owner, filePath: method.filePath, known: new Map() };
          collect(method.returns, context, method.name, action !== undefined);
        }
      }
    }
    // Turn the collected types into one each.
    return [...found.values()].map(({ types, ...datum }) => {
      const type = types.length > 1 ? combineOrMixed(types) : types[0];
      // An action `results()` that gives `Results` does not mean itself.
      const hidesMember = datum.hidesMember || actionNames.has(datum.name.toLowerCase());
      return { ...datum, hidesMember, type: type && !isNothing(type) ? type : null };
    });
  }

  /**
   * Named entries of whatever array or `ArrayData` an expression stands for.
   *
   * @param {PhpExpr | undefined} expr - The expression, if there is one.
   * @param {Context} context - What the names in it refer to.
   * @param {Set<PhpExpr>} seen - Expressions already followed, so that a circle ends.
   * @returns {{ entry: ArrayEntry; context: Context }[]} Each entry with the context its
   *   value belongs to.
   */
  private entriesOf(expr: PhpExpr | undefined, context: Context, seen: Set<PhpExpr>): { entry: ArrayEntry; context: Context }[] {
    if (!expr || seen.has(expr)) {
      return [];
    }
    seen.add(expr);
    /**
     * Continue with a part of the expression.
     *
     * @param {PhpExpr | undefined} next - The part, if there is one.
     * @param {Context} at - Its context, when it is in another method.
     * @returns {{ entry: ArrayEntry; context: Context; }[]} The entries of that part.
     */
    const follow = (next: PhpExpr | undefined, at = context) => this.entriesOf(next, at, seen);
    // Look through anything that wraps an array, and give up on the rest.
    switch (expr.kind) {
      case 'array':
      case 'filled':
        return [
          // `$data = [...]; $data['Total'] = 1;` has the entries of both.
          ...(expr.kind === 'filled' ? follow(expr.of) : []),
          ...expr.entries.flatMap((entry) =>
            // `...$other` adds its own entries; items without a name are no use here.
            entry.isSpread ? follow(entry.value) : entry.key !== null ? [{ entry, context }] : []
          ),
        ];
      // Any of the options may be what is given, so collect them all.
      case 'either':
        return expr.options.flatMap((e) => follow(e));
      case 'merged':
        return expr.parts.flatMap((e) => follow(e));
      case 'new':
        // `new ArrayData(['Title' => $title])`
        return isArrayData(expr.name) ? follow(expr.args[0]) : [];
      case 'member': {
        const { on, name, args } = expr;
        // `$this->customise($a)->customise($b)`: both count.
        if (name === 'customise') {
          return [...follow(on), ...follow(args[0])];
        }
        // `ArrayData::create([...])`
        if (on.kind === 'class' && name === 'create') {
          return isArrayData(on.name) ? follow(args[0]) : [];
        }
        // A helper such as `$this->templateData()`.
        const isOwnMethod = expr.isCall && (on.kind === 'this' || (on.kind === 'class' && on.name === 'static'));
        const helper = isOwnMethod ? this.php.method(context.self, name) : undefined;
        const at = helper && { self: context.self, owner: helper.owner, filePath: helper.filePath, known: new Map() };
        // Its expressions belong to the class that declares the helper.
        return helper?.returns?.flatMap((e) => follow(e, at)) ?? [];
      }
      default:
        return [];
    }
  }

  /**
   * The combined type of every `return` in a method.
   *
   * Methods may call each other in a circle.  A method that is already being worked out
   * counts as `NOTHING`, and `lowest` records how far up `open` that shortcut reaches.
   * Results that depend on it may be incomplete, so only the method at that level is
   * cached.
   *
   * @param {PhpMember} member - A method with `returns`.
   * @param {string} self - The class it is called on.
   * @returns {Inferred | null} The type, `NOTHING` when it only returns null, or null
   *   when unknown.
   */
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
    // Too deep.  Setting `lowest` keeps the methods in between from being cached.
    if (this.open.length >= MAX_DEPTH) {
      this.lowest = 0;
      return null;
    }
    // From here until `finally`, this method counts as being worked out.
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

  /**
   * {@link work}, but only once for each expression.
   *
   * @param {PhpExpr} expr - The expression.
   * @param {Context} context - What the names in it refer to.
   * @returns {Inferred | null} Its type, or null when it is not known.
   */
  private evaluate(expr: PhpExpr, context: Context): Inferred | null {
    let result = context.known.get(expr);
    if (result === undefined) {
      result = this.work(expr, context);
      context.known.set(expr, result);
    }
    return result;
  }

  /**
   * The type of one expression.
   *
   * @param {PhpExpr} expr - The expression.
   * @param {Context} context - What the names in it refer to.
   * @returns {Inferred | null} Its type, or null when it is not known.
   */
  private work(expr: PhpExpr, context: Context): Inferred | null {
    /**
     * Evaluate a part in the same context.
     *
     * @param {PhpExpr} e - The part.
     * @returns {Inferred | null} Its type, or null when it is not known.
     */
    const evaluate = (e: PhpExpr): Inferred | null => this.evaluate(e, context);
    switch (expr.kind) {
      case 'unknown':
      case 'class':
        // A class name by itself is not a value a template can use.
        return null;
      case 'nothing':
        return NOTHING;
      // `false` stays apart from `bool`, as it often means "none".  See `combine`.
      case 'scalar':
        return { ...NOTHING, label: expr.isFalse ? 'false' : expr.name };
      case 'type':
        return this.declared(expr.type, [context.self]);
      case 'this':
        return { classes: [context.self], list: false };
      case 'new':
        return this.construct(this.className(expr.name, context), expr.args, context);
      case 'item': {
        // `$posts[0]`, or the variable of a `foreach` over `$posts`.
        const list = evaluate(expr.of);
        return list?.list ? itemOf(list) : null;
      }
      case 'array':
        // With keys it is a plain array to a template; without, a list of its items.
        return expr.entries.some((e) => e.isKeyed || e.isSpread)
          ? { ...NOTHING, label: 'array' }
          : listOf(expr.entries.map((e) => evaluate(e.value)));
      // `$items = []; $items[] = $post;`: the additions say what an empty list holds.
      // Anything that started with contents keeps the type of those.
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
      // `+` adds numbers or joins arrays.  Any other mix is not understood.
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

  /**
   * The type of `$object->name` or `$object->name()`.
   *
   * @param {PhpExpr & { kind: 'member' }} expr - The property or call.
   * @param {Context} context - What the names in it refer to.
   * @returns {Inferred | null} Its type, or null when it is not known.
   */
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
    // Otherwise, find out what the object is first.
    const target = this.evaluate(on, context);
    if (!target) {
      return null;
    }
    if (name === 'customise') {
      return target; // It still has everything the object had.
    }
    // Lists: an item, the same list, a count, a yes or no, or nothing we know.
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
    // It may be one of several classes, which then have to agree.
    return target.classes.length > 0 ? combine(target.classes.map((c) => this.read(c, name, isCall))) : null;
  }

  /**
   * The type of `Foo::name()`.  The ORM's own static methods, such as `Post::get()`, are
   * handled here because their declarations do not say which class they return.
   *
   * @param {string} on - The class as written, which may be `static` or `parent`.
   * @param {string} name - The method.
   * @param {PhpExpr[]} args - What it is given.
   * @param {Context} context - What the names in the call refer to.
   * @returns {Inferred | null} Its type, or null when it is not known.
   */
  private staticCall(on: string, name: string, args: PhpExpr[], context: Context): Inferred | null {
    // `parent::index()` is looked up from the class the code is in, but still runs on
    // `self`.
    if (on === 'parent') {
      const parent = this.php.get(context.owner)?.parent;
      const method = parent ? this.php.method(parent, name) : undefined;
      return method ? this.valueOf(method, context.self) : null;
    }
    const cls = this.className(on, context);
    const method = this.php.method(cls, name);
    // A project may define its own `get()` or `create()`, which then decides.
    const isProjects = method !== undefined && !method.owner.startsWith('SilverStripe\\');
    const isStatic = !method?.type?.name || method.type.name === 'static';
    // `Foo::create()` and `Foo::singleton()` give a `Foo`.
    if (!isProjects && isStatic && /^(?:create|singleton)$/.test(name)) {
      return this.construct(cls, args, context);
    }
    // `DataObject::get(Post::class)` is the long way to write `Post::get()`.
    const isGeneral = cls === DATA_OBJECT || /(?:^|\\)Versioned$/.test(cls);
    const record = isGeneral
      ? args[0]?.kind === 'class' ? this.className(args[0].name, context) : null
      : this.isDataObject(cls) ? cls : null;
    if (!isProjects && record) {
      // Several records, then a single one.
      if (/^(?:get|get_by_stage)$/.test(name)) {
        return { classes: [record], list: true };
      }
      if (/^(?:get_by_id|get_one|get_one_by_stage)$/.test(name)) {
        return { classes: [record], list: false };
      }
    }
    // Any other static method is treated like a normal one.
    return method && !isGeneral ? this.valueOf(method, cls) : null;
  }

  /**
   * The type of `new Foo(…)` or `Foo::create(…)`.  A list takes its items from its first
   * argument.
   *
   * @param {string} cls - Full name of the class.
   * @param {PhpExpr[]} args - What its constructor is given.
   * @param {Context} context - What the names in the arguments refer to.
   * @returns {Inferred} The object, or a list with the items it holds.
   */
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

  /**
   * What PHP gets for `$object->name`, which for fields is the plain value.
   *
   * @param {string} cls - Full name of the object's class.
   * @param {string} name - The property or method.
   * @param {boolean} isCall - Whether it is written with parentheses.
   * @returns {Inferred | null} Its type, or null when it is not known.
   */
  private read(cls: string, name: string, isCall: boolean): Inferred | null {
    const members = this.php.members(cls);
    // `$page->Author()` may be a relation, which has no method of its own.
    const member = isCall
      ? (this.php.method(cls, name) ??
        members.find((m) => m.kind === 'relation' && m.name.toLowerCase() === name.toLowerCase()))
      : findMember(members, name);
    // PHP sees the raw value: a `Varchar` field is a string here.
    if (member?.kind === 'db') {
      const field = shortNameOf(member.type?.name ?? '');
      const raw = RAW_FIELDS.find(([re]) => re.test(field))?.[1];
      return raw ? { ...NOTHING, label: raw } : null;
    }
    // `$casting` only says how a template shows it, not what PHP gets.
    return member && member.kind !== 'casting' ? this.valueOf(member, cls) : null;
  }

  /**
   * The type of a member: as declared, else from its code, else from its PHP type.
   *
   * @param {PhpMember} member - The member.
   * @param {string} self - The class it is read on.
   * @returns {Inferred | null} Its type, or null when it is not known.
   */
  private valueOf(member: PhpMember, self: string): Inferred | null {
    const { type, detail } = member;
    if (type?.name) {
      return this.declared(type, [self]);
    }
    // The declaration names no class, so its code may say more.
    const inferred = member.returns ? this.fromReturns(member, self) : null;
    if (inferred && !isNothing(inferred)) {
      return inferred;
    }
    // A list of unknown items is still a list.
    if (type) {
      return this.declared(type, [self]);
    }
    // `?string` and `string|null` are both `string`.  Group 1 is the type.
    const scalar = /^\??(string|int|float|bool|array)(?:\|null)?$/i.exec(detail ?? '')?.[1].toLowerCase();
    return scalar ? { ...NOTHING, label: scalar } : inferred;
  }

  /**
   * A declared type as a result, with `static` filled in.
   *
   * @param {TypeRef} type - The type as declared.
   * @param {string[]} self - What `static` stands for.
   * @returns {Inferred} The same type.
   */
  private declared({ name, list }: TypeRef, self: string[]): Inferred {
    return { classes: name === 'static' ? self : name ? [name] : [], list };
  }

  /**
   * Replaces `static` and `parent` with the class they stand for.
   *
   * @param {string} name - A class name, `static` or `parent`.
   * @param {Context} context - What those two refer to.
   * @returns {string} A full class name.
   */
  private className(name: string, { self, owner }: Context): string {
    return name === 'static' ? self : name === 'parent' ? (this.php.get(owner)?.parent ?? owner) : name;
  }

  /**
   * Whether a class is a database record.
   *
   * @param {string} cls - Full name of the class.
   * @returns {boolean} True if it is or extends `DataObject`.
   */
  private isDataObject(cls: string): boolean {
    // Checking `parent` too makes this work when the framework is not installed.
    return this.php.ancestry(cls).some((c) => c.fqcn === DATA_OBJECT || c.parent === DATA_OBJECT);
  }

  /**
   * Goes by the name, e.g. `ArrayList`, unless it is a DataObject.
   *
   * @param {string} cls - Full name of the class.
   * @returns {boolean} True if it holds items.
   */
  private isList(cls: string): boolean {
    return /List$/.test(cls) && !this.isDataObject(cls);
  }
}

/**
 * The context for code in one of the classes an object is composed of.
 *
 * @param {string} self - The class of the object.
 * @param {PhpClass} cls - The class the code is in.
 * @returns {Context} A context without results yet.
 */
function contextOf(self: string, { fqcn, filePath }: PhpClass): Context {
  return { self, owner: fqcn, filePath, known: new Map() };
}

/**
 * Whether this is `$this`, perhaps customised, rather than some other object.
 *
 * @param {PhpExpr} expr - What is being rendered.
 * @returns {boolean} True if every possible value is `$this`.
 */
function isOwn(expr: PhpExpr): boolean {
  return (
    expr.kind === 'this' ||
    (expr.kind === 'member' && expr.name === 'customise' && isOwn(expr.on)) ||
    (expr.kind === 'either' && expr.options.every(isOwn))
  );
}

/**
 * Whether this is SilverStripe's `ArrayData`, in any namespace.
 *
 * @param {string} cls - Name of the class.
 * @returns {boolean} True if so.
 */
function isArrayData(cls: string): boolean {
  return /(?:^|\\)ArrayData$/.test(cls);
}

/**
 * Whether a type says nothing at all, like that of `null`.
 *
 * @param {Inferred} type - The type.
 * @returns {boolean} True if so.
 */
function isNothing({ classes, list, label }: Inferred): boolean {
  return classes.length === 0 && !list && label === undefined;
}

/**
 * The type of one item of a list.
 *
 * @param {Inferred} list - The list.
 * @returns {Inferred | null} The item, or null when the list does not say what it holds.
 */
function itemOf({ classes }: Inferred): Inferred | null {
  return classes.length > 0 ? { classes, list: false } : null;
}

/**
 * A list of these values, whose item type is only known when they agree.
 *
 * @param {(Inferred | null)[]} items - The type of each value.
 * @returns {Inferred} The list, marked as empty when there are none.
 */
function listOf(items: (Inferred | null)[]): Inferred {
  if (items.length === 0) {
    return { classes: [], list: true, isEmpty: true };
  }
  const item = combine(items);
  return { classes: item && !item.list ? item.classes : [], list: true };
}

/**
 * One type for several possible values.
 *
 * @param {(Inferred | null)[]} types - The type of each.
 * @returns {Inferred | null} A type that covers them all, or null if any is unknown or
 *   they conflict.
 */
function combine(types: (Inferred | null)[]): Inferred | null {
  const known = types.filter((t): t is Inferred => t !== null);
  if (known.length < types.length) {
    return null;
  }
  // `return $this->Author() ?: false`: only the object is worth describing.
  const objects = known.filter((t) => t.classes.length > 0 || t.list);
  if (objects.length > 0) {
    const { list } = objects[0];
    // `[]` and a list of posts make a list of posts, so empty lists don't count.
    const filled = objects.filter((t) => !t.isEmpty);
    // An object in one case and a list in the other has no single type.
    if (objects.some((t) => t.list !== list)) {
      return null;
    }
    // Only empty lists, or all the classes together.  One list of unknown items makes
    // the items of the whole unknown.
    return filled.length === 0
      ? objects[0]
      : {
          classes: filled.some((t) => t.classes.length === 0) ? [] : [...new Set(filled.flatMap((t) => t.classes))],
          list,
        };
  }
  // No objects, so describe the plain values, e.g. `int|string`.
  const labels = new Set(known.flatMap((t) => t.label?.split('|') ?? []));
  // `false` next to a string means "none"; alone, it is a bool.
  if (labels.delete('false') && labels.size === 0) {
    labels.add('bool');
  }
  return labels.size > 0 ? { ...NOTHING, label: [...labels].join('|') } : NOTHING;
}

/**
 * For a name given in several places: `mixed` unless they agree.  The classes are kept,
 * so that completion can still offer the members of each.
 *
 * @param {(Inferred | null)[]} types - The type in each place.
 * @returns {Inferred} The shared type, or one labelled `mixed`.
 */
function combineOrMixed(types: (Inferred | null)[]): Inferred {
  const type = combine(types) ?? NOTHING;
  // `null` and `false` stand for "none", and `[]` for a list of anything.
  const telling = types.filter((t) => !t || !(isNothing(t) || t.label === 'false' || t.isEmpty));
  // Unknown values, and lists of unknown items, could be anything.
  const isUnknown = telling.some((t) => !t || (t.list && t.classes.length === 0));
  // Written out as text, so that equal types count once.
  const kinds = new Set(telling.map((t) => t && [t.list, t.label, ...[...t.classes].sort()].join()));
  // An empty list in one place and a single value in another.
  const hasOther = types.some((t) => t?.isEmpty) && telling.some((t) => t && !t.list);
  return isUnknown || kinds.size > 1 || hasOther ? { ...type, label: 'mixed' } : type;
}

/**
 * A class name without its namespace.
 *
 * @param {string} fqcn - The full name.
 * @returns {string} The last part.
 */
function shortNameOf(fqcn: string): string {
  return fqcn.slice(fqcn.lastIndexOf('\\') + 1);
}
