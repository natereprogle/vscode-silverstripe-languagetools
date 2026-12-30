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

import { FunctionBody, type PhpExpr, type PhpSource } from './phpExpressions';
import { mask, matchBracket, splitTopLevel, within } from './phpText';
import { normaliseName } from './templateIndex';

/** A type as far as templates care: a class, and whether there is a list of them. */
export interface TypeRef {
  /** Class name, `'static'` for the owning class, or null when unknown. */
  name: string | null;
  /** True for lists; `name` is then the type of each item. */
  list: boolean;
}

/** `casting` entries only describe the type of a method declared elsewhere. */
export type MemberKind = 'method' | 'property' | 'db' | 'relation' | 'casting';

/** Something on a class that a template can name. */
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
  /** The description in its docblock, without the tags. */
  doc?: string;
  /** False for private, protected and static methods, and properties that aren't public. */
  isPublic: boolean;
  /** Methods only. */
  params?: PhpParam[];
  /** What its code returns, when that says more than its declaration. */
  returns?: PhpExpr[];
}

/** A `renderWith()` call. */
export interface PhpRender {
  /** Empty when the name is worked out at runtime. */
  templates: string[];
  /** The object it is called on, with any `customise()`, and its second argument. */
  data: PhpExpr[];
  /** Name of the method the call is in. */
  method: string;
}

/** A parameter of a method. */
export interface PhpParam {
  /** As written in PHP, e.g. `int $width = 100`. */
  label: string;
  name: string;
  required: boolean;
  variadic: boolean;
  /** From `@param`. */
  doc?: string;
}

/** A class, trait or interface and everything found in it. */
export interface PhpClass {
  /** Full name with its namespace, e.g. `App\Page`. */
  fqcn: string;
  /** Name without its namespace. */
  shortName: string;
  /** Full name of the class it extends. */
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
  /** Its `renderWith()` calls, with the data each one gives. */
  renders: PhpRender[];
  /** `$allowed_actions`: methods whose result is given to the class's own templates. */
  actions: string[];
  /** Strings in its code that could be a template's name. */
  literals: string[];
  /** Its members can't all be listed: it has `__get`, or `customise($data)`. */
  isDynamic: boolean;
  /** Names its code may give to a template, e.g. `customise(['Total' => 1])`. */
  providedNames: string[];
}

/**
 * The start of a class, up to its `{`.  Groups: its name, and its parent if any. The
 * lookbehind skips `Foo::class` and names such as `$class`.
 */
const CLASS_RE =
  /(?<![:\w$>\\])(?:class|trait|interface)\s+(\w+)(?:\s+extends\s+([\w\\]+))?[^{;]*\{/g;
/** A method up to its `(`.  Groups: its modifiers, and its name. */
const METHOD_RE =
  /((?:(?:public|protected|private|static|abstract|final)\s+)*)function\s+&?\s*(\w+)\s*\(/g;
/** A property.  Groups: visibility, other modifiers, type, and name without the `$`. */
const PROPERTY_RE =
  /\b(public|protected|private|var)\s+((?:(?:static|readonly)\s+)*)(\??[\w\\|&]+\s+)?\$(\w+)/g;
/**
 * A SilverStripe config property up to its value, e.g. `private static $db = `. Group 1 is
 * its name.
 */
const CONFIG_RE =
  /\bstatic\s+(?:\??[\w\\|]+\s+)?\$(db|fixed_fields|casting|has_one|belongs_to|has_many|many_many|belongs_many_many|extensions|allowed_actions|template|templates|controller_template)\s*=\s*/g;
/** Up to the `(` of a call whose first argument names a template. */
export const RENDER_CALL =
  '(?:->|::)\\s*(?:renderWith|setTemplate|setHTMLTemplate|setPlainTemplate|setFieldHolderTemplate)\\s*\\(|\\bSSViewer(?:::create)?\\s*\\(';
/** {@link RENDER_CALL} as a regex. */
const RENDER_RE = new RegExp(RENDER_CALL, 'g');

/** Data handed to a template.  The number is which argument holds it. */
const DATA_CALLS: [RegExp, number][] = [
  [/->\s*(?:customise|setDynamicData)\s*\(/g, 0],
  [/->\s*renderWith\s*\(/g, 1],
];
/**
 * Names that code may give a template: `'Name' =>`, `['Name'] =` and `->Name =`. Group 2
 * is a name in quotes, and group 3 one that is assigned as a property.
 */
const PROVIDED_RE = /(['"])([A-Za-z_]\w*)\1\s*(?:=>|\]\s*=(?!=))|->\s*([A-Za-z_]\w*)\s*=(?![=>])/g;

/** What comes before `->renderWith()` when an object renders itself. */
const OWN_RENDER_RE = /\$this\s*(?:->\s*customise\s*\([\s\S]*\)\s*)?$/;
/** Any string that could be the name of a template or class.  Group 2 is its text. */
const LITERAL_RE = /(['"])([A-Za-z_][\w\\/-]*)\1/g;

/** Declared types that leave open what a template gets. */
const VAGUE_RE = /^\??(?:mixed|array|iterable|object)(?:\|null)?$/i;

/** Relations that give a list.  The others give one object. */
const LIST_CONFIG = new Set(['has_many', 'many_many', 'belongs_many_many']);
/** Types without a class, which have no members to offer. */
const PRIMITIVES = new Set([
  'string', 'int', 'integer', 'float', 'double', 'bool', 'boolean', 'true', 'false', 'array',
  'void', 'null', 'mixed', 'never', 'object', 'iterable', 'callable', 'resource', 'scalar',
]);

/** A template named by a string in PHP.  The offsets leave out the quotes. */
export interface RenderedName {
  /** With `/` between its parts, however it was written. */
  name: string;
  start: number;
  end: number;
}

/** A call that names one or more templates. */
export interface RenderCall {
  /** E.g. `renderWith`, or `SSViewer` for its constructor. */
  method: string;
  /** Names given as plain strings. */
  names: RenderedName[];
  /** Given a list, SilverStripe uses the first that exists. */
  isList: boolean;
  /** Every name is a plain string, so nothing is decided at runtime. */
  isFixed: boolean;
}

/**
 * Calls that name a template, e.g. `->renderWith(['App/Card', 'Page'])`.
 *
 * @param {string} content - Text of a PHP file, which may be incomplete.
 * @returns {RenderCall[]} The calls that have an argument, in the order they appear.
 */
export function renderCalls(content: string): RenderCall[] {
  // `code` has comments and strings blanked, and `text` only comments.  Offsets are the
  // same in both, so `code` is searched and strings are read from `text`.
  const { code, text } = mask(content);
  return [...code.matchAll(RENDER_RE)].flatMap((m) => {
    const open = m.index + m[0].length - 1;
    // Only the first argument names a template.
    const [argument] = splitTopLevel(code, open + 1, matchBracket(code, open));
    if (!argument) {
      return [];
    }
    // It may be one name or a list of them; either way, look at each entry.
    const array = /^\s*(?:array\s*\(|\[)/.exec(code.slice(...argument));
    const inside = array ? argument[0] + array[0].length : 0;
    const entries = array
      ? splitTopLevel(code, inside, matchBracket(code, inside - 1)).filter((e) => text.slice(...e).trim())
      : [argument];
    const names = entries.flatMap(([from, to]) => {
      // One string and nothing else.  Groups: everything up to the name, the quote, and
      // the name.  `Foo::class . '_x'` does not match, so it is left out of `names`.
      const literal = /^(\s*(['"]))([\w\\/-]*)\2\s*$/.exec(text.slice(from, to));
      const start = from + (literal?.[1].length ?? 0);
      return literal
        ? { name: literal[3].replace(/\\+/g, '/'), start, end: start + literal[3].length }
        : [];
    });
    return {
      // Drops `->` or `::` before the name, and `::create` after `SSViewer`.
      method: /(\w+)(?:::create)?\s*\($/.exec(m[0])![1],
      names,
      isList: array !== null,
      isFixed: names.length === entries.length && names.every((n) => n.name),
    };
  });
}

/**
 * Every class, trait and interface in a file, with what a template can reach.
 *
 * @param {string} content - Text of the PHP file, which may be incomplete.
 * @param {string} filePath - Its path, to go into each class and member.
 * @returns {PhpClass[]} The classes in the order they appear; empty when there are none.
 */
export function parsePhp(content: string, filePath: string): PhpClass[] {
  const { code, text } = mask(content);

  const classes: PhpClass[] = [];
  const position = positionFinder(content);
  const matches = [...code.matchAll(CLASS_RE)];
  if (matches.length === 0) {
    return classes;
  }
  // The namespace and imports come before the first class.
  const names = new NameResolver(code.slice(0, matches[0].index), content);

  for (const m of matches) {
    // Everything below is only looked for between the class's own braces.
    const bodyStart = m.index + m[0].length - 1;
    const bodyEnd = matchBracket(code, bodyStart);
    const fqcn = names.declare(m[1]);
    const cls: PhpClass = {
      fqcn,
      shortName: m[1],
      parent: m[2] ? names.resolve(m[2]) : null,
      mixins: [],
      filePath,
      // Search after the keyword, whose letters may contain the name: `interface face`.
      ...position(m.index + m[0].indexOf(m[1], m[0].search(/\s/))),
      members: [],
      templates: [],
      lentTemplates: [],
      renders: [],
      actions: [],
      literals: [],
      isDynamic: false,
      providedNames: [],
    };
    /**
     * Add a member to this class.
     *
     * @param {number} offset - Where its name is in the file.
     * @param {Omit<PhpMember, 'owner' | 'filePath' | 'line' | 'character'>} member - What
     *   is known about it, apart from its location and owner.
     * @returns {void} Nothing.  Changes `cls.members`.
     */
    const add = (offset: number, member: Omit<PhpMember, 'owner' | 'filePath' | 'line' | 'character'>): void => {
      cls.members.push({ ...member, owner: fqcn, filePath, ...position(offset) });
    };

    // Config, methods, and data for templates each have a reader of their own.
    readConfig(code, text, bodyStart, bodyEnd, names, cls, add);
    readMethods({ content, code, text, position, names }, bodyStart, bodyEnd, cls, add);
    readTemplateData(code, text, bodyStart, bodyEnd, cls);

    // Properties.  Static ones are config, which was read above.
    for (const p of within(PROPERTY_RE, code, bodyStart, bodyEnd)) {
      if (!p[2].includes('static')) {
        // The `@var` in the docblock helps when PHP declares no type.
        const annotated = names.annotation(/@var\s+([\w\\?|[\]-]+(?:<[^>\n]*>+)?)/.exec(docblockBefore(content, p.index))?.[1]);
        add(p.index + p[0].length - p[4].length, {
          name: p[4],
          kind: 'property',
          detail: p[3]?.trim() ?? annotated,
          type: names.type(p[3]) ?? names.type(annotated),
          isPublic: p[1] === 'public' || p[1] === 'var',
        });
      }
    }
    // Traits: `use A, B;` or `use A { ... }`.  Group 1 is the list of names.
    for (const t of within(/^[ \t]*use\s+([\w\\,\s]+)[;{]/gm, code, bodyStart, bodyEnd)) {
      cls.mixins.push(...t[1].split(',').map((n) => names.resolve(n.trim())));
    }
    // Templates named in calls such as `renderWith()`.
    for (const r of within(RENDER_RE, code, bodyStart, bodyEnd)) {
      const open = r.index + r[0].length - 1;
      const [firstArg] = splitTopLevel(code, open + 1, matchBracket(code, open));
      if (firstArg) {
        const rendered = templateNames(text.slice(...firstArg), names, fqcn);
        cls.templates.push(...rendered);
        // Look back to the start of the statement.  Unless it is `$this` that is rendered,
        // the template may be for some other object.
        const statement = code.slice(bodyStart, r.index);
        if (!OWN_RENDER_RE.test(statement.slice(Math.max(...[';', '{', '}'].map((c) => statement.lastIndexOf(c))) + 1))) {
          cls.lentTemplates.push(...rendered);
        }
      }
    }
    // Every string that might name a template, for finding out which are unused.
    cls.literals = [...new Set([...text.slice(bodyStart, bodyEnd).matchAll(LITERAL_RE)].map((l) => l[2]))];
    // Members that only the docblock of the class describes.
    readAnnotations(docblockBefore(content, m.index), m.index, names, add);
    classes.push(cls);
  }
  return classes;
}

/** Adds a member to the class being read, given the offset of its name. */
type AddMember = (
  offset: number,
  member: Omit<PhpMember, 'owner' | 'filePath' | 'line' | 'character'>
) => void;

/**
 * Reads the static config: fields, relations, casting, extensions, actions and templates.
 *
 * @param {string} code - The file with comments and strings blanked.
 * @param {string} text - The file with only comments blanked.
 * @param {number} start - Offset where the class body starts.
 * @param {number} end - Offset where the class body ends.
 * @param {NameResolver} names - Resolves class names as this file writes them.
 * @param {PhpClass} cls - The class being read.
 * @param {AddMember} add - Adds a member to it.
 * @returns {void} Nothing.  Adds members through `add`, and mixins, actions and templates
 *   to `cls`.
 */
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
    // The value is an array up to its closing bracket, or anything up to the `;`.
    const valueStart = m.index + m[0].length;
    const array = /^(?:array\s*\(|\[)/.exec(code.slice(valueStart, valueStart + 12));
    const valueEnd = array
      ? matchBracket(code, valueStart + array[0].length - 1)
      : code.indexOf(';', valueStart);

    // `$template`, `$templates` and `$controller_template` name what it renders.
    if (key.includes('template')) {
      cls.templates.push(...templateNames(text.slice(valueStart, valueEnd), names, cls.fqcn));
      continue;
    }
    // Everything else is only understood as an array.
    if (!array) {
      continue;
    }
    for (const [from, to] of splitTopLevel(code, valueStart + array[0].length, valueEnd)) {
      const entry = text.slice(from, to);
      // Group 2 is the action, in `'show'` as well as in `'show' => 'ADMIN'`.
      if (key === 'allowed_actions') {
        cls.actions.push(...[...entry.matchAll(/^\s*(['"])(\w+)\1/g)].map((m) => m[2]));
        continue;
      }
      // Entries may have a key, as in `'name' => Extension::class`.
      if (key === 'extensions') {
        const name = names.reference(entry.replace(/^[\s\S]*=>/, ''));
        if (name) {
          cls.mixins.push(name);
        }
        continue;
      }
      // What is left is `'Name' => value`.  Groups: the quote, the name, and the value.
      const pair = /^\s*(['"])(\w+)\1\s*=>\s*([\s\S]*)$/.exec(entry);
      if (!pair) {
        continue;
      }
      const [, , name, value] = pair;
      const offset = from + entry.indexOf(name);
      // Fields and casting: the value is a field type such as `'Varchar(255)'`.
      if (key === 'db' || key === 'fixed_fields' || key === 'casting') {
        const spec = names.reference(value) ?? '';
        // The type without its arguments.
        const field = /^[\w\\]+/.exec(spec)?.[0];
        add(offset, {
          name,
          kind: key === 'casting' ? 'casting' : 'db',
          // A type in quotes is shown as written, with its arguments.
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
        // `Post.Author` names the relation on the other side; only the class counts.
        type: { name: target ? target.split('.')[0] : null, list: LIST_CONFIG.has(key) },
        isPublic: true,
      });
    }
  }
}

/**
 * Reads the methods and the `renderWith()` calls inside them.  A body is only looked into
 * when the declaration leaves the type open or it calls `customise()`.
 *
 * @param {PhpSource & { names: NameResolver }} source - The file in its several forms,
 *   and how to resolve its names.
 * @param {number} start - Offset where the class body starts.
 * @param {number} end - Offset where the class body ends.
 * @param {PhpClass} cls - The class being read.
 * @param {AddMember} add - Adds a member to it.
 * @returns {void} Nothing.  Adds methods through `add`, and render calls to
 *   `cls.renders`.
 */
function readMethods(
  source: PhpSource & { names: NameResolver },
  start: number,
  end: number,
  cls: PhpClass,
  add: AddMember
): void {
  const { content, code, text, names } = source;
  // Most files have no such call, so checking once saves searching each method.
  const rendersAny = code.includes('renderWith');
  for (const m of within(METHOD_RE, code, start, end)) {
    const name = m[2];
    // A template never names a magic method.  `readTemplateData()` looks at these.
    if (name.startsWith('__')) {
      continue;
    }
    const open = m.index + m[0].length - 1;
    const close = matchBracket(code, open);
    // The return type after the `)`, e.g. `: ?DataList`.
    const declared = /^\s*:\s*([?\w\\|&() \t]+)/.exec(code.slice(close + 1, close + 200))?.[1].trim();
    const doc = docblockBefore(content, m.index);
    // The type in the docblock, which may be more precise.
    const annotated = names.annotation(/@return\s+(\$this|[\w\\?|[\]-]+(?:<[^>\n]*>+)?)/.exec(doc)?.[1]);
    const declaredType = names.type(declared);
    const annotatedType = names.type(annotated);
    // An annotation can say what a list holds; a native type cannot.
    const type = declaredType?.name ? declaredType : (annotatedType ?? declaredType);
    const detail = annotatedType?.list ? annotated : (declared ?? annotated);
    // Parameters are read from `text`, because defaults may be strings.
    const params = readParams(splitTopLevel(code, open + 1, close).map((p) => text.slice(...p)), doc);

    // See what the body returns, but only if the declaration doesn't settle it: it names
    // no class, and is missing or as vague as `array`.  A customised result also gives a
    // template more than its type says.
    const [bodyStart, bodyEnd] = bodyAfter(code, close);
    const body = new FunctionBody(source, bodyStart, bodyEnd, params.map((p) => ({ name: p.name, type: paramType(p, doc, names) })));
    const isCustomised = /\bcustomise\b/.test(code.slice(bodyStart, bodyEnd));
    const isDeclared = type?.name || (!type && detail && !VAGUE_RE.test(detail));
    const returns = !isDeclared || isCustomised ? body.returns() : [];

    add(m.index + m[0].lastIndexOf(name), {
      name,
      kind: 'method',
      type,
      detail,
      doc: docSummary(doc),
      isPublic: !/\b(?:private|protected|static)\b/.test(m[1]),
      params,
      ...(returns.length > 0 && { returns }),
    });

    // Each `->renderWith($template, $data)` in the body, with what it is called on.
    const renders = rendersAny ? within(/(?:\?->|->)\s*renderWith\s*\(/g, code, bodyStart, bodyEnd) : [];
    for (const r of renders) {
      const call = r.index + r[0].length - 1;
      const [template, data] = splitTopLevel(code, call + 1, matchBracket(code, call));
      if (template) {
        cls.renders.push({
          templates: templateNames(text.slice(...template), names, cls.fqcn),
          data: [body.receiver(r.index), ...(data ? [body.read(...data)] : [])],
          method: name,
        });
      }
    }
  }
}

/**
 * Finds the `{ }` after a method's parameters.
 *
 * @param {string} code - The file with comments and strings blanked.
 * @param {number} close - Offset of the `)` that ends the parameters.
 * @returns {[number, number]} `[start, end]` of the body.  Both are `close` for a method
 *   without one, such as an abstract method.
 */
function bodyAfter(code: string, close: number): [number, number] {
  const open = code.indexOf('{', close);
  const semicolon = code.indexOf(';', close);
  // A `;` before the next `{` means that brace belongs to something later.
  return open === -1 || (semicolon !== -1 && semicolon < open) ? [close, close] : [open, matchBracket(code, open)];
}

/**
 * The native type of a parameter, or the one in its `@param`.
 *
 * @param {PhpParam} param - The parameter as {@link readParams} gives it.
 * @param {string} doc - Docblock of the method.
 * @param {NameResolver} names - Resolves placeholders and the like in annotations.
 * @returns {string | undefined} The type as written.  A vague one such as `array` is only
 *   used when the docblock has nothing better, and undefined means there is none at all.
 */
function paramType({ label, name }: PhpParam, doc: string, names: NameResolver): string | undefined {
  // What comes before `$name`, without modifiers of a promoted property, `&` or `...`.
  const native = /^(?:(?:public|protected|private|readonly)\s+)*([?\w\\|]+)\s+[&.]*\$/.exec(label)?.[1];
  return native && !VAGUE_RE.test(native)
    ? native
    : (names.annotation(new RegExp(`@param\\s+([^\\s$]+)\\s+[&.]*\\$${name}\\b`).exec(doc)?.[1]) ?? native);
}

/**
 * What the class gives to templates beyond its own members.
 *
 * @param {string} code - The file with comments and strings blanked.
 * @param {string} text - The file with only comments blanked.
 * @param {number} start - Offset where the class body starts.
 * @param {number} end - Offset where the class body ends.
 * @param {PhpClass} cls - The class being read.
 * @returns {void} Nothing.  Sets `providedNames`, and `isDynamic` where names can't be
 *   listed.
 */
function readTemplateData(code: string, text: string, start: number, end: number, cls: PhpClass): void {
  const provided = new Set<string>();
  for (const m of within(METHOD_RE, code, start, end)) {
    // These answer for names that are declared nowhere.
    if (/^__(?:get|call)$/i.test(m[2])) {
      cls.isDynamic = true;
    }
    const close = matchBracket(code, m.index + m[0].length - 1);
    const body = text.slice(...bodyAfter(code, close));
    // Any key or property set here might end up in a template.
    for (const name of body.matchAll(PROVIDED_RE)) {
      provided.add(name[2] ?? name[3]);
    }
    // SilverStripe asks these methods which variables a class adds to all templates, and
    // they list the names as strings.
    if (/^get_template_(?:global|iterator)_variables$/.test(m[2])) {
      for (const name of body.matchAll(/['"](\w+)['"]/g)) {
        provided.add(name[1]);
      }
    }
  }
  cls.providedNames = [...provided];

  // Data that is not written out as an array, as in `customise($data)`, could hold any
  // name.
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

/**
 * Parameters as written, with their descriptions from `@param`.
 *
 * @param {string[]} sources - The code of each parameter.
 * @param {string} doc - Docblock of the method.
 * @returns {PhpParam[]} One entry for each source that has a variable in it.
 */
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
      // Group 1 is the text after the name, on the same line.
      doc: new RegExp(`@param\\s+[^\\n$]*\\$${name}\\b[ \\t]*([^\\n]*)`).exec(doc)?.[1].replace(/\*\/$/, '').trim() || undefined,
    };
  });
}

/**
 * Reads the `@property` and `@method` tags, which describe what `__get` / `__call`
 * provide.
 *
 * @param {string} doc - Docblock of the class, up to the class itself.
 * @param {number} docEnd - Offset where `doc` ends.
 * @param {NameResolver} names - Resolves class names as this file writes them.
 * @param {AddMember} add - Adds a member to the class.
 * @returns {void} Nothing.  Adds members through `add`.
 */
function readAnnotations(doc: string, docEnd: number, names: NameResolver, add: AddMember): void {
  const start = docEnd - doc.length;
  // Groups: which tag, the type, and the name.
  for (const m of doc.matchAll(
    /@(property(?:-read)?|method)\s+(?:static\s+)?([\w\\?|[\]-]+(?:<[^>\n]*>+)?)\s+\$?(\w+)/g
  )) {
    add(start + m.index + m[0].length - m[3].length, {
      name: m[3],
      kind: m[1] === 'method' ? 'method' : 'property',
      type: names.type(names.annotation(m[2])),
      detail: names.annotation(m[2]),
      isPublic: true,
    });
  }
}

/**
 * Short DB field names such as `Varchar(255)` live in the ORM namespace.
 *
 * @param {string} name - Field type without its arguments, e.g. `Varchar` or `DBVarchar`.
 * @returns {string} The full class name.  One with a namespace is returned as it is.
 */
function dbFieldClass(name: string): string {
  return name.includes('\\')
    ? name
    : `SilverStripe\\ORM\\FieldType\\DB${name.replace(/^DB(?=[A-Z])/, '')}`;
}

/**
 * Template names in an expression: `'App/Card'`, `Card::class . '_wide'`, `static::class`.
 *
 * @param {string} expression - PHP code, with its strings.
 * @param {NameResolver} names - Resolves class names as this file writes them.
 * @param {string} self - Full name of the class the code is in, for `static` and `self`.
 * @returns {string[]} Names as `normaliseName` gives them, in the order they appear.
 */
function templateNames(expression: string, names: NameResolver, self: string): string[] {
  const out: string[] = [];
  // Either a class with an optional suffix (groups 1 and 2) or a string (group 4). A
  // string that is followed by `=>` is a key and not a name.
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

/**
 * Turns names as written in one file into full class names, using its `namespace` and
 * `use` statements.
 */
class NameResolver {
  /** Namespace of the file; empty when it has none. */
  private readonly namespace: string;
  /** Lower-case name used in the file → full class name. */
  private readonly imports = new Map<string, string>();

  /** Placeholders such as the `T` of `@template T`, which are not classes. */
  private readonly placeholders: Set<string>;

  /**
   * Reads the namespace and imports of a file.
   *
   * @param {string} header - Code before the first class, with comments and strings
   *   blanked.
   * @param {string} content - The whole file, for the `@template` tags in its docblocks.
   */
  constructor(header: string, content = '') {
    this.placeholders = new Set(['T', ...[...content.matchAll(/@template(?:-\w+)?\s+(\w+)/g)].map((m) => m[1])]);
    this.namespace = /\bnamespace\s+([\w\\]+)/.exec(header)?.[1] ?? '';
    // `use A\B;`, `use A\B as C;` and `use A\{B, C as D};`.  Groups: the name or shared
    // prefix, the list in braces, and the alias.
    for (const m of header.matchAll(/^\s*use\s+(?!function\b|const\b)([\w\\]+)(?:\{([^}]*)\})?(?:\s+as\s+(\w+))?\s*;/gm)) {
      // Make a list of `[name, alias]` in both cases.  Without braces the prefix is
      // already the whole name, so nothing is added to it.
      const imported = m[2]
        ? m[2].split(',').map((part) => part.trim().split(/\s+as\s+/)).filter(([name]) => name)
        : [['', m[3]]];
      for (const [name, alias] of imported) {
        const full = (m[1] + name).replace(/^\\/, '');
        // Without an alias, a class goes by the last part of its name.
        this.imports.set((alias ?? full.slice(full.lastIndexOf('\\') + 1)).toLowerCase(), full);
      }
    }
  }

  /**
   * The full name of a class declared in this file.
   *
   * @param {string} name - Name as in `class Name`.
   * @returns {string} The name below the file's namespace.
   */
  declare(name: string): string {
    return this.namespace ? `${this.namespace}\\${name}` : name;
  }

  /**
   * The full name of a class this file refers to.
   *
   * @param {string} name - Name as written: `Foo`, `Foo\Bar` or `\Foo\Bar`.
   * @returns {string} The full name, without a leading backslash.
   */
  resolve(name: string): string {
    if (name.startsWith('\\')) {
      return name.slice(1);
    }
    // Only the first part can be an import: with `use App\Models`, `Models\Post` is
    // `App\Models\Post`.  Anything else is below the current namespace.
    const [head, ...rest] = name.split('\\');
    const imported = this.imports.get(head.toLowerCase());
    return imported ? [imported, ...rest].join('\\') : this.declare(name);
  }

  /**
   * The class named by a `Foo::class` or `'App\\Foo'` expression.
   *
   * @param {string} expression - PHP code that starts with either.
   * @returns {string | null} The full class name, or whatever text the string holds.
   *   Null when it is something else.
   */
  reference(expression: string): string | null {
    const constant = /^\s*([\w\\]+)::class/.exec(expression);
    if (constant) {
      return this.resolve(constant[1]);
    }
    // Group 2 is the text of the string.  It is a full name already.
    const literal = /^\s*(['"])([\s\S]*?)\1/.exec(expression);
    return literal ? literal[2].replace(/\\\\/g, '\\').replace(/^\\/, '') : null;
  }

  /**
   * A docblock type in plain PHP terms: `class-string<Foo>` is a `string`.
   *
   * @param {string | undefined} raw - The type as written, or undefined when there is
   *   none.
   * @returns {string | undefined} The plain type.  Undefined for a placeholder, which
   *   says nothing by itself.
   */
  annotation(raw: string | undefined): string | undefined {
    // In turn: `non-empty-string` → `string`, `positive-int` → `int`, and `array-key` →
    // `int|string`.
    const plain = raw
      ?.replace(/\b(?:[a-z]+-)+string\b(?:<[^>]*>)?/g, 'string')
      .replace(/\b(?:[a-z]+-)+(int|array|list)\b/g, '$1')
      .replace(/\barray-key\b/g, 'int|string');
    return plain?.split('|').some((part) => this.isPlaceholder(part.replace(/^\?/, ''))) ? undefined : plain;
  }

  /**
   * Whether a name is a placeholder such as `T`, unless the file imports a class called
   * that.
   *
   * @param {string} name - Name as written in a docblock.
   * @returns {boolean} True when it does not stand for a class.
   */
  private isPlaceholder(name: string): boolean {
    return this.placeholders.has(name) && !this.imports.has(name.toLowerCase());
  }

  /**
   * The first class or list in a PHP or docblock type.
   *
   * @param {string | undefined} raw - The type as written, e.g. `?DataList<Post>`, or
   *   undefined.
   * @returns {TypeRef | undefined} The type.  Undefined when it only names types without
   *   a class, such as `string`.
   */
  type(raw: string | undefined): TypeRef | undefined {
    if (!raw) {
      return undefined;
    }
    // Split unions, but not the commas or pipes inside generics.
    for (const part of raw.trim().split(/[|&](?![^<]*>)/)) {
      // Drop the `?` of a nullable type and any brackets around it.
      const name = part.trim().replace(/^[?(]+|[)]+$/g, '');
      if (/^(?:static|self|\$this)$/i.test(name)) {
        return { name: 'static', list: false };
      }
      // What a list holds: `Post` in `Post[]`, `DataList<Post>` and `array<int, Post>`.
      const item = /^([\w\\]+)\[\]$/.exec(name)?.[1] ?? /<(?:.*,\s*)?\??([\w\\&]+)>+$/.exec(name)?.[1];
      if (item) {
        if (/\bstatic\b/.test(item)) {
          return { name: 'static', list: true };
        }
        return { name: PRIMITIVES.has(item.toLowerCase()) || this.isPlaceholder(item) ? null : this.resolve(item), list: true };
      }
      // No item type was found, but it may still be a list: by a name ending in `List`, or
      // as `array<...>`.
      const generic = /^([\w\\]+)[<{]/.exec(name)?.[1];
      if (/List$/.test(generic ?? name) || (generic && PRIMITIVES.has(generic.toLowerCase()))) {
        // `array<int, array{…}>`: a list, but not of anything with a class.
        return { name: null, list: true };
      }
      // Any other name is a class.  If not, try the next part of the union.
      if (name && !PRIMITIVES.has(name.replace(/^\\/, '').toLowerCase())) {
        return { name: this.resolve(name), list: false };
      }
    }
    return undefined;
  }
}

/**
 * Read a type written outside PHP, where no namespace or imports apply.
 *
 * @param {string} raw - The type, e.g. from a `@var` comment in a template.
 * @returns {TypeRef | undefined} The type, or undefined when it names no class or list.
 */
export function parseType(raw: string): TypeRef | undefined {
  return new NameResolver('').type(raw);
}

/* ── text helpers ────────────────────────────────────────────────────────── */

/**
 * The docblock directly above `offset`, up to and including the gap.
 *
 * @param {string} content - Text of the file.
 * @param {number} offset - Where the class, method or property starts.
 * @returns {string} The text from the start of the docblock up to `offset`, or an empty
 *   string when there is none.
 */
function docblockBefore(content: string, offset: number): string {
  // No need to look further back than any docblock is likely to be long.
  const before = content.slice(Math.max(0, offset - 6000), offset);
  const start = before.lastIndexOf('/**');
  if (start === -1) {
    return '';
  }
  const doc = before.slice(start);
  // It only belongs to what follows if nothing but attributes and modifiers is in between.
  const gap = doc.slice(doc.indexOf('*/') + 2);
  return doc.includes('*/') && /^(?:\s|#\[[^\n]*\]|abstract|final|readonly)*$/.test(gap) ? doc : '';
}

/**
 * The text of a docblock before its first tag, without the asterisks.
 *
 * @param {string} doc - Docblock as {@link docblockBefore} gives it.
 * @returns {string | undefined} The text, or undefined when there is none or it is only
 *   `{@inheritdoc}`.
 */
function docSummary(doc: string): string | undefined {
  const lines = doc
    .replace(/^\/\*\*|\*\/[\s\S]*$/g, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\*?\s?/, '').trim());
  const tag = lines.findIndex((l) => l.startsWith('@'));
  const summary = lines.slice(0, tag === -1 ? undefined : tag).join('\n').trim();
  return summary && !/^\{@inheritdoc\}$/i.test(summary) ? summary : undefined;
}

/**
 * Turns offsets into lines and characters, by binary search over the starts of the lines.
 *
 * @param {string} content - Text of the file.
 * @returns {(offset: number) => { line: number; character: number }} A function that
 *   gives the position of an offset, counting from zero.
 */
function positionFinder(content: string): (offset: number) => { line: number; character: number } {
  // Offset of the first character of each line.
  const starts = [0];
  for (let i = content.indexOf('\n'); i !== -1; i = content.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }
  return (offset) => {
    // Narrow down to the last line that starts at or before the offset.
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
