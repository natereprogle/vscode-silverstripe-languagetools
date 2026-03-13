/**
 * phpIndexer.ts
 *
 * Scans PHP files in the workspace and builds an in-memory index of classes,
 * methods, and properties. This index is used by the definition provider to
 * resolve SilverStripe template variables to their PHP implementations.
 *
 * Parsing strategy: regex-based (no PHP runtime dependency). This handles
 * the vast majority of SilverStripe codebases which follow PSR-4 conventions.
 *
 * The indexer runs asynchronously by yielding between file batches so the VS
 * Code UI remains responsive.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import { logDebug, logWarn } from '../logger';

/** A single indexed PHP member (method or property). */
export interface PhpMember {
  /** The member name as it appears in PHP (e.g. `getTitle`, `Title`). */
  name: string;
  /** The member kind. */
  kind: 'method' | 'property';
  /** 0-based line number in the source file. */
  line: number;
  /** 0-based character offset of the member name on its line. */
  character: number;
  /** The absolute path to the PHP file that declares this member. */
  filePath: string;
  /**
   * The PHP class name returned by this member, if determinable.
   * Used for chained variable type resolution (e.g. resolving `$Page.Title`
   * requires knowing that `$Page` returns a `Page` object).
   * Primitive types (`string`, `int`, etc.) are excluded — only class names
   * that could resolve to a template scope object are stored here.
   */
  returnType?: string;
}

/** Information about a single indexed PHP class. */
export interface PhpClassInfo {
  /** Fully-qualified class name (e.g. `App\PageType\HomePage`). */
  fqcn: string;
  /** Simple class name without namespace (e.g. `HomePage`). */
  shortName: string;
  /** The namespace of this class (e.g. `App\PageType`), or empty string. */
  namespace: string;
  /** Name of the parent class as written in PHP (may not be fully qualified). */
  parentClass: string | null;
  /** The absolute path to the PHP file that declares this class. */
  filePath: string;
  /** 0-based line number of the class declaration. */
  line: number;
  /** All indexed members of this class. */
  members: PhpMember[];
  /**
   * Names from `$has_one`, `$has_many`, `$many_many` etc. — these are
   * accessible as template variables that resolve to related objects.
   */
  relations: Map<string, string>;
}

/** The full project index. */
export interface PhpIndex {
  /** Map from FQCN → class info. */
  byFqcn: Map<string, PhpClassInfo>;
  /** Map from short class name → array of classes (multiple namespaces may share a name). */
  byShortName: Map<string, PhpClassInfo[]>;
}

// ─── Regex Patterns ──────────────────────────────────────────────────────────

const NAMESPACE_RE = /^namespace\s+([\w\\]+)\s*;/m;
const CLASS_RE = /^(?:abstract\s+|final\s+)?class\s+(\w+)(?:\s+extends\s+([\w\\]+))?/m;
const METHOD_RE = /^\s*(?:public|protected|private|static|\s)*function\s+(\w+)\s*\(/gm;
const PROPERTY_RE = /^\s*(?:public|protected|private|static|\s)*\$(\w+)\s*(?:=|;)/gm;
const RELATION_KEY_VALUE_RE = /['"](\w+)['"]\s*=>\s*['"]([\\.\w]+)['"]/g;
const STATIC_ARRAY_RE =
  /private\s+static\s+array\s+\$(db|has_one|has_many|many_many|belongs_many_many|belongs_to)\s*=\s*\[([^\]]*)\]/gs;

// Batch size for async yielding between file reads.
const BATCH_SIZE = 20;

// ─── Public-facing options ───────────────────────────────────────────────────

/**
 * Options controlling which PHP files are included in the index.
 *
 * - If `includeFolders` is non-empty, **only** those workspace-relative
 *   folders are scanned.  `includeVendor` is ignored.
 * - Otherwise, the default folder set is scanned (`app/`, `src/`, `themes/`,
 *   `mysite/`) plus `vendor/` when `includeVendor` is `true`, minus the
 *   patterns listed in `exclude`.
 */
export interface IndexOptions {
  includeVendor: boolean;
  /** Glob patterns to exclude from the scan. Supports any valid VS Code workspace glob pattern. */
  exclude: string[];
  /**
   * If non-empty, ONLY these workspace-relative folders are indexed.
   * Overrides `exclude`, `includeVendor`, and the default folder set.
   */
  includeFolders: string[];
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Build a fresh {@link PhpIndex} by scanning PHP files in the workspace.
 *
 * @param options    - Controls which files are included/excluded.
 * @param onProgress - Optional callback invoked with `[done, total]` counts.
 * @param token      - Cancellation token; resolves the promise early if cancelled.
 * @returns The completed index.
 */
export async function buildIndex(
  options: IndexOptions,
  onProgress?: (done: number, total: number) => void,
  token?: vscode.CancellationToken
): Promise<PhpIndex> {
  const index: PhpIndex = {
    byFqcn: new Map(),
    byShortName: new Map(),
  };

  const { includeGlob, excludeGlob } = buildGlobs(options);
  logDebug('Starting PHP index scan.', {
    includeGlob,
    excludeGlob: excludeGlob ?? null,
  });

  const uris = await vscode.workspace.findFiles(includeGlob, excludeGlob);
  const total = uris.length;
  logDebug('PHP index scan discovered candidate files.', { totalFiles: total });

  for (let i = 0; i < total; i++) {
    if (token?.isCancellationRequested) {
      logDebug('PHP index scan cancelled before completion.', {
        processedFiles: i,
        totalFiles: total,
      });
      break;
    }

    // Yield between batches to keep UI responsive.
    if (i > 0 && i % BATCH_SIZE === 0) {
      await yieldToEventLoop();
      onProgress?.(i, total);
      logDebug('PHP index scan progress checkpoint.', {
        processedFiles: i,
        totalFiles: total,
      });
    }

    try {
      const classInfo = await indexFile(uris[i].fsPath);
      if (classInfo) {
        addToIndex(index, classInfo);
      }
    } catch {
      // Skip files that can't be read or parsed.
      logWarn('Skipping PHP file during indexing due to read/parse failure.', {
        filePath: uris[i].fsPath,
      });
    }
  }

  onProgress?.(total, total);
  logDebug('PHP index scan completed.', {
    totalFiles: total,
    indexedClasses: index.byFqcn.size,
  });
  return index;
}

/**
 * Update the index for a single changed PHP file. Call this from the
 * `onDidSaveTextDocument` handler to keep the index fresh without a full rebuild.
 *
 * @param index   - The existing index to mutate.
 * @param filePath - Absolute path to the saved `.php` file.
 */
export async function updateIndexForFile(
  index: PhpIndex,
  filePath: string
): Promise<void> {
  logDebug('Updating index for single PHP file.', { filePath });

  // Remove any existing entries for this file.
  removeFromIndex(index, filePath);

  try {
    const classInfo = await indexFile(filePath);
    if (classInfo) {
      addToIndex(index, classInfo);
      logDebug('Indexed PHP class from changed file.', {
        filePath,
        fqcn: classInfo.fqcn,
      });
    } else {
      logDebug('Changed PHP file contains no class declaration; index entry removed.', {
        filePath,
      });
    }
  } catch {
    // File may have been deleted; that's fine — removal already happened above.
    logDebug('Incremental index skipped file after save (likely deleted/unreadable).', {
      filePath,
    });
  }
}

/**
 * Walk the class hierarchy and collect all members accessible from `fqcn`,
 * including inherited ones. Returns members from the class itself first,
 * then parent classes.
 *
 * @param index - The project index.
 * @param fqcn  - The fully-qualified class name to start from.
 * @returns A flat array of all accessible {@link PhpMember}s.
 */
export function getMembersInHierarchy(
  index: PhpIndex,
  fqcn: string
): PhpMember[] {
  const seen = new Set<string>();
  const result: PhpMember[] = [];

  let current: PhpClassInfo | undefined = index.byFqcn.get(fqcn);
  while (current) {
    if (seen.has(current.fqcn)) {
      break;
    }
    seen.add(current.fqcn);
    result.push(...current.members);

    if (!current.parentClass) {
      break;
    }

    // Try to resolve the parent class — it may be a short name or FQCN.
    current =
      index.byFqcn.get(current.parentClass) ??
      index.byFqcn.get(
        buildFqcn(current.namespace, current.parentClass)
      ) ??
      index.byShortName.get(current.parentClass)?.[0];
  }

  return result;
}

/**
 * Find all members across the entire index that match `memberName` (case-insensitive
 * getX → X or x matching). Used as the fallback "show all references" path.
 *
 * @param index      - The project index.
 * @param memberName - The template variable name (without `$`), e.g. `Title`.
 * @returns All matching {@link PhpMember}s from any class.
 */
export function findAllMemberMatches(
  index: PhpIndex,
  memberName: string
): PhpMember[] {
  const results: PhpMember[] = [];

  for (const classInfo of index.byFqcn.values()) {
    for (const member of classInfo.members) {
      if (memberMatchesVariable(member.name, memberName)) {
        results.push(member);
      }
    }
  }

  return results;
}

// ─── Serialisation ────────────────────────────────────────────────────────────

/** Serialise the index to JSON for persistent storage. */
export function serialiseIndex(index: PhpIndex): string {
  const classes: PhpClassInfo[] = [];
  for (const classInfo of index.byFqcn.values()) {
    classes.push({
      ...classInfo,
      // Convert Map to plain object for JSON.
      relations: classInfo.relations as unknown as Map<string, string>,
    });
  }
  return JSON.stringify({ classes, relations: classes.map((c) => [...c.relations.entries()]) });
}

/** Deserialise an index previously produced by {@link serialiseIndex}. */
export function deserialiseIndex(json: string): PhpIndex {
  const index: PhpIndex = { byFqcn: new Map(), byShortName: new Map() };
  try {
    const parsed = JSON.parse(json) as {
      classes: (Omit<PhpClassInfo, 'relations'> & { relations: unknown })[];
      relations: [string, string][][];
    };
    parsed.classes.forEach((raw, i) => {
      const classInfo: PhpClassInfo = {
        ...raw,
        relations: new Map(parsed.relations[i] ?? []),
      };
      addToIndex(index, classInfo);
    });
  } catch {
    // Corrupt cache — return empty index, will be rebuilt.
    logWarn('Failed to deserialise cached PHP index; cache will be rebuilt.');
  }
  return index;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Parse a single PHP file and return its {@link PhpClassInfo}, or `null` if
 * no class is declared in the file.
 */
async function indexFile(filePath: string): Promise<PhpClassInfo | null> {
  const content = await fs.promises.readFile(filePath, 'utf-8');
  return parsePhpContent(content, filePath);
}

/**
 * Parse PHP source content and extract class/member information.
 * Only the first class declaration in each file is indexed (standard PSR-4).
 */
export function parsePhpContent(
  content: string,
  filePath: string
): PhpClassInfo | null {
  const nsMatch = NAMESPACE_RE.exec(content);
  const namespace = nsMatch ? nsMatch[1] : '';

  const classMatch = CLASS_RE.exec(content);
  if (!classMatch) {
    return null;
  }

  const shortName = classMatch[1];
  const parentClass = classMatch[2] ?? null;
  const fqcn = buildFqcn(namespace, shortName);

  // Find the 0-based line/char of the class name itself.
  const classNameOffset = classMatch.index + classMatch[0].indexOf(shortName);
  const { line: classLine } = getLineAndChar(content, classNameOffset);

  const members: PhpMember[] = [];
  const relations = new Map<string, string>();

  // Extract methods.
  METHOD_RE.lastIndex = 0;
  let methodMatch: RegExpExecArray | null;
  while ((methodMatch = METHOD_RE.exec(content)) !== null) {
    const name = methodMatch[1];
    // Skip magic methods other than getters.
    if (name.startsWith('__') && name !== '__toString') {
      continue;
    }

    // Compute line/char from the name's absolute offset to avoid the off-by-one
    // that occurs when ^\ s* in METHOD_RE consumes a blank line before the
    // declaration — methodMatch.index would point to the blank line, not the
    // actual declaration line.
    const nameAbsOffset = methodMatch.index + methodMatch[0].indexOf(name);
    const { line, character } = getLineAndChar(content, nameAbsOffset);

    // Extract return type from PHP 7+ type hint or PHPDoc.
    const returnType = extractReturnType(content, methodMatch.index);

    members.push({ name, kind: 'method', line, character, filePath, returnType });
  }

  // Extract instance properties (non-static public/protected/private $prop).
  PROPERTY_RE.lastIndex = 0;
  let propMatch: RegExpExecArray | null;
  while ((propMatch = PROPERTY_RE.exec(content)) !== null) {
    const name = propMatch[1];
    // Skip static SilverStripe config arrays ($db, $has_one, etc.) — those are
    // handled by the relations extraction below.
    if (['db', 'has_one', 'has_many', 'many_many', 'belongs_many_many', 'belongs_to'].includes(name)) {
      continue;
    }

    // Same offset-from-name fix as for methods.
    const dollarAbsOffset = propMatch.index + propMatch[0].indexOf('$' + name);
    const { line, character } = getLineAndChar(content, dollarAbsOffset);
    members.push({ name, kind: 'property', line, character, filePath });
  }

  // Extract ORM relations as virtual members accessible in templates.
  STATIC_ARRAY_RE.lastIndex = 0;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = STATIC_ARRAY_RE.exec(content)) !== null) {
    const arrayBody = relMatch[2];
    RELATION_KEY_VALUE_RE.lastIndex = 0;
    let kvMatch: RegExpExecArray | null;
    while ((kvMatch = RELATION_KEY_VALUE_RE.exec(arrayBody)) !== null) {
      relations.set(kvMatch[1], kvMatch[2]);
    }
  }

  return {
    fqcn,
    shortName,
    namespace,
    parentClass,
    filePath,
    line: classLine,
    members,
    relations,
  };
}

/** Add a {@link PhpClassInfo} to both index maps. */
function addToIndex(index: PhpIndex, classInfo: PhpClassInfo): void {
  index.byFqcn.set(classInfo.fqcn, classInfo);

  const existing = index.byShortName.get(classInfo.shortName) ?? [];
  existing.push(classInfo);
  index.byShortName.set(classInfo.shortName, existing);
}

/** Remove all entries for a given file path from both index maps. */
function removeFromIndex(index: PhpIndex, filePath: string): void {
  for (const [fqcn, classInfo] of index.byFqcn) {
    if (classInfo.filePath === filePath) {
      index.byFqcn.delete(fqcn);

      const list = index.byShortName.get(classInfo.shortName);
      if (list) {
        const updated = list.filter((c) => c.filePath !== filePath);
        if (updated.length === 0) {
          index.byShortName.delete(classInfo.shortName);
        } else {
          index.byShortName.set(classInfo.shortName, updated);
        }
      }
    }
  }
}

/** Build a fully-qualified class name from namespace + short name. */
function buildFqcn(namespace: string, shortName: string): string {
  return namespace ? `${namespace}\\${shortName}` : shortName;
}

/**
 * Compute both the 0-based line number and the 0-based character offset on
 * that line for a given absolute character offset in `content`.
 *
 * This replaces the old `getLineNumber` helper.  Using the name's absolute
 * offset (rather than `match.index`) correctly handles cases where
 * `^\ s*` in a regex consumed a preceding blank line — the name is always
 * on the correct line regardless of where the regex match started.
 */
function getLineAndChar(
  content: string,
  offset: number
): { line: number; character: number } {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (content[i] === '\n') {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, character: offset - lineStart };
}

/**
 * Extract the PHP return type for a method whose match starts at `matchStart`.
 *
 * Checks (in order):
 *  1. PHP 7+ return type hint — `): ReturnType {`
 *  2. PHPDoc `@return` tag in the docblock immediately before the method.
 *
 * Primitive and scalar types (`string`, `int`, `bool`, etc.) are excluded
 * since they cannot be template scope objects.
 */
function extractReturnType(
  content: string,
  matchStart: number
): string | undefined {
  // Look up to 400 characters ahead for the opening `{` of the method body.
  const preview = content.slice(matchStart, matchStart + 400);
  const braceIdx = preview.indexOf('{');
  const signature = braceIdx !== -1 ? preview.slice(0, braceIdx) : preview;

  // PHP 7+ return type: `) : ?ReturnType`
  const typeHintMatch = /\)\s*:\s*\??(\\?[\w\\]+)/.exec(signature);
  if (typeHintMatch) {
    const rt = normaliseReturnType(typeHintMatch[1]);
    if (rt) { return rt; }
  }

  // PHPDoc @return in the docblock that immediately precedes the method.
  const before = content.slice(Math.max(0, matchStart - 600), matchStart);
  const docEnd = before.lastIndexOf('*/');
  if (docEnd !== -1) {
    const docStart = before.lastIndexOf('/**', docEnd);
    if (docStart !== -1) {
      const docBlock = before.slice(docStart, docEnd + 2);
      const docReturnMatch = /@return\s+([\w\\]+)/.exec(docBlock);
      if (docReturnMatch) {
        return normaliseReturnType(docReturnMatch[1]);
      }
    }
  }

  return undefined;
}

/** Strip leading backslash; return `undefined` for primitive/scalar types. */
function normaliseReturnType(raw: string): string | undefined {
  const PRIMITIVES = new Set([
    'string', 'int', 'integer', 'float', 'double', 'bool', 'boolean',
    'array', 'void', 'null', 'mixed', 'never', 'object',
    'static', 'self', 'parent', 'iterable', 'callable',
  ]);
  const clean = raw.replace(/^\\/, '');
  return PRIMITIVES.has(clean.toLowerCase()) ? undefined : (clean || undefined);
}

/**
 * Return `true` when a PHP member name matches a template variable name.
 *
 * SilverStripe's `ModelData::obj()` / `__get()` resolves `$Title` to:
 *  1. `$Title` property (exact name)
 *  2. `Title()` method (exact name)
 *  3. `getTitle()` method (getter prefix)
 *  4. `isTitle()` / `hasTitle()` (boolean accessor conventions)
 *
 * This function is intentionally broad — it returns `true` for any of the
 * above forms so that the fallback "show all references" path surfaces every
 * potential candidate.  Caller-side priority ordering is handled by
 * `findBestMember` in the definition provider.
 *
 * @param memberName    - The PHP member name (e.g. `getTitle`, `Title`).
 * @param variable - The template variable name (e.g. `title`).
 */
export function memberMatchesVariable(
  memberName: string,
  variable: string
): boolean {
  const lm = memberName.toLowerCase();
  const vm = variable.toLowerCase();
  return (
    lm === vm ||
    lm === `get${vm}` ||
    lm === `is${vm}` ||
    lm === `has${vm}`
  );
}

/** Build include/exclude globs from {@link IndexOptions}. */
function buildGlobs(options: IndexOptions): { includeGlob: string; excludeGlob: string | undefined } {
  // ── Include ──────────────────────────────────────────────────────────────
  let includeGlob: string;
  if (options.includeFolders.length > 0) {
    // Only index the explicitly listed folders — ignore exclude settings.
    const patterns = options.includeFolders.map((f) =>
      f.replace(/\/+$/, '') + '/**/*.php'
    );
    includeGlob = patterns.length === 1 ? patterns[0] : `{${patterns.join(',')}}`;
    return { includeGlob, excludeGlob: undefined };
  }

  includeGlob = options.includeVendor
    ? '**/*.php'
    : '{app,src,themes,mysite}/**/*.php';

  // ── Exclude ───────────────────────────────────────────────────────────────
  const excludePatterns = [...options.exclude];
  if (!options.includeVendor) {
    excludePatterns.push('**/vendor/**');
  }

  const excludeGlob =
    excludePatterns.length > 0 ? `{${excludePatterns.join(',')}}` : undefined;

  return { includeGlob, excludeGlob };
}

/** Yield execution back to the event loop for one tick. */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
