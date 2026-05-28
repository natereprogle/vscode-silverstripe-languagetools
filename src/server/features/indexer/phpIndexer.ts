/**
 * phpIndexer.ts
 *
 * Scans PHP files in the workspace and builds an in-memory index of classes,
 * methods, and properties.  The definition resolver consumes this index to
 * map SilverStripe template variables to their PHP implementations.
 *
 * Parsing is regex-based — no PHP runtime dependency.  PSR-4 conventions
 * cover the vast majority of SilverStripe codebases.
 *
 * The indexer yields between file batches so other LSP requests can be
 * processed concurrently.
 */

import * as fs from 'fs';
import fastGlob from 'fast-glob';

import { logDebug, logWarn } from '../../logger';

/** A single indexed PHP member (method or property). */
export interface PhpMember {
  name: string;
  kind: 'method' | 'property';
  line: number;
  character: number;
  filePath: string;
  /** Inferred PHP class name returned by this member (omitted for primitives). */
  returnType?: string;
}

/** Information about a single indexed PHP class. */
export interface PhpClassInfo {
  fqcn: string;
  shortName: string;
  namespace: string;
  parentClass: string | null;
  filePath: string;
  line: number;
  members: PhpMember[];
  /** Static $has_one / $has_many / $many_many / $belongs_to relations. */
  relations: Map<string, string>;
}

export interface PhpIndex {
  byFqcn: Map<string, PhpClassInfo>;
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

const BATCH_SIZE = 20;

export interface IndexOptions {
  /** Workspace roots to scan. */
  workspaceFolders: string[];
  /** Include `vendor/` (large; off by default). */
  includeVendor: boolean;
  /** Glob patterns to exclude (ignored when `includeFolders` is non-empty). */
  exclude: string[];
  /** If non-empty, only these workspace-relative folders are indexed. */
  includeFolders: string[];
  /** Cancellation token (function form keeps the LSP dep out of this module). */
  isCancelled?: () => boolean;
}

/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Build a fresh {@link PhpIndex} by scanning PHP files in `workspaceFolders`.
 */
export async function buildIndex(
  options: IndexOptions,
  onProgress?: (done: number, total: number) => void
): Promise<PhpIndex> {
  const index: PhpIndex = {
    byFqcn: new Map(),
    byShortName: new Map(),
  };

  const allPaths = await collectPhpFilePaths(options);
  const total = allPaths.length;
  logDebug('PHP index scan discovered candidate files.', { totalFiles: total });

  for (let i = 0; i < total; i++) {
    if (options.isCancelled?.()) {
      logDebug('PHP index scan cancelled before completion.', {
        processedFiles: i,
        totalFiles: total,
      });
      break;
    }

    if (i > 0 && i % BATCH_SIZE === 0) {
      await yieldToEventLoop();
      onProgress?.(i, total);
    }

    try {
      const classInfo = await indexFile(allPaths[i]);
      if (classInfo) {
        addToIndex(index, classInfo);
      }
    } catch {
      logWarn('Skipping PHP file during indexing due to read/parse failure.', {
        filePath: allPaths[i],
      });
    }
  }

  onProgress?.(total, total);
  return index;
}

export async function updateIndexForFile(
  index: PhpIndex,
  filePath: string
): Promise<void> {
  removeFromIndex(index, filePath);
  try {
    const classInfo = await indexFile(filePath);
    if (classInfo) {
      addToIndex(index, classInfo);
    }
  } catch {
    // File may have been deleted; removal already happened above.
  }
}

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
    current =
      index.byFqcn.get(current.parentClass) ??
      index.byFqcn.get(buildFqcn(current.namespace, current.parentClass)) ??
      index.byShortName.get(current.parentClass)?.[0];
  }
  return result;
}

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

export function serialiseIndex(index: PhpIndex): string {
  const classes: PhpClassInfo[] = [];
  for (const classInfo of index.byFqcn.values()) {
    classes.push({
      ...classInfo,
      relations: classInfo.relations as unknown as Map<string, string>,
    });
  }
  return JSON.stringify({
    classes,
    relations: classes.map((c) => [...c.relations.entries()]),
  });
}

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
    logWarn('Failed to deserialise cached PHP index; cache will be rebuilt.');
  }
  return index;
}

/* ── internals ───────────────────────────────────────────────────────────── */

async function indexFile(filePath: string): Promise<PhpClassInfo | null> {
  const content = await fs.promises.readFile(filePath, 'utf-8');
  return parsePhpContent(content, filePath);
}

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

  const classNameOffset = classMatch.index + classMatch[0].indexOf(shortName);
  const { line: classLine } = getLineAndChar(content, classNameOffset);

  const members: PhpMember[] = [];
  const relations = new Map<string, string>();

  METHOD_RE.lastIndex = 0;
  let methodMatch: RegExpExecArray | null;
  while ((methodMatch = METHOD_RE.exec(content)) !== null) {
    const name = methodMatch[1];
    if (name.startsWith('__') && name !== '__toString') {
      continue;
    }
    const nameAbsOffset = methodMatch.index + methodMatch[0].indexOf(name);
    const { line, character } = getLineAndChar(content, nameAbsOffset);
    const returnType = extractReturnType(content, methodMatch.index);
    members.push({ name, kind: 'method', line, character, filePath, returnType });
  }

  PROPERTY_RE.lastIndex = 0;
  let propMatch: RegExpExecArray | null;
  while ((propMatch = PROPERTY_RE.exec(content)) !== null) {
    const name = propMatch[1];
    if (
      ['db', 'has_one', 'has_many', 'many_many', 'belongs_many_many', 'belongs_to'].includes(name)
    ) {
      continue;
    }
    const dollarAbsOffset = propMatch.index + propMatch[0].indexOf('$' + name);
    const { line, character } = getLineAndChar(content, dollarAbsOffset);
    members.push({ name, kind: 'property', line, character, filePath });
  }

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

function addToIndex(index: PhpIndex, classInfo: PhpClassInfo): void {
  index.byFqcn.set(classInfo.fqcn, classInfo);
  const existing = index.byShortName.get(classInfo.shortName) ?? [];
  existing.push(classInfo);
  index.byShortName.set(classInfo.shortName, existing);
}

function removeFromIndex(index: PhpIndex, filePath: string): void {
  for (const [fqcn, classInfo] of index.byFqcn) {
    if (classInfo.filePath !== filePath) {
      continue;
    }
    index.byFqcn.delete(fqcn);
    const list = index.byShortName.get(classInfo.shortName);
    if (!list) {
      continue;
    }
    const updated = list.filter((c) => c.filePath !== filePath);
    if (updated.length === 0) {
      index.byShortName.delete(classInfo.shortName);
    } else {
      index.byShortName.set(classInfo.shortName, updated);
    }
  }
}

function buildFqcn(namespace: string, shortName: string): string {
  return namespace ? `${namespace}\\${shortName}` : shortName;
}

function getLineAndChar(
  content: string,
  offset: number
): { line: number; character: number } {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (content[i] === '\n') {
      line += 1;
      lineStart = i + 1;
    }
  }
  return { line, character: offset - lineStart };
}

function extractReturnType(
  content: string,
  matchStart: number
): string | undefined {
  const preview = content.slice(matchStart, matchStart + 400);
  const braceIdx = preview.indexOf('{');
  const signature = braceIdx !== -1 ? preview.slice(0, braceIdx) : preview;

  const typeHintMatch = /\)\s*:\s*\??(\\?[\w\\]+)/.exec(signature);
  if (typeHintMatch) {
    const rt = normaliseReturnType(typeHintMatch[1]);
    if (rt) {
      return rt;
    }
  }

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

function normaliseReturnType(raw: string): string | undefined {
  const PRIMITIVES = new Set([
    'string', 'int', 'integer', 'float', 'double', 'bool', 'boolean',
    'array', 'void', 'null', 'mixed', 'never', 'object',
    'static', 'self', 'parent', 'iterable', 'callable',
  ]);
  const clean = raw.replace(/^\\/, '');
  return PRIMITIVES.has(clean.toLowerCase()) ? undefined : (clean || undefined);
}

export function memberMatchesVariable(
  memberName: string,
  variable: string
): boolean {
  const lm = memberName.toLowerCase();
  const vm = variable.toLowerCase();
  return lm === vm || lm === `get${vm}` || lm === `is${vm}` || lm === `has${vm}`;
}

async function collectPhpFilePaths(options: IndexOptions): Promise<string[]> {
  const result: string[] = [];
  for (const root of options.workspaceFolders) {
    const patterns = buildGlobPatterns(options);
    const excludePatterns = buildExcludePatterns(options);
    const files = await fastGlob(patterns, {
      cwd: root,
      ignore: excludePatterns,
      absolute: true,
      onlyFiles: true,
      followSymbolicLinks: false,
      dot: false,
      suppressErrors: true,
    });
    result.push(...files);
  }
  return result;
}

function buildGlobPatterns(options: IndexOptions): string[] {
  if (options.includeFolders.length > 0) {
    return options.includeFolders.map((f) => `${f.replace(/\/+$/, '')}/**/*.php`);
  }
  return options.includeVendor
    ? ['**/*.php']
    : ['app/**/*.php', 'src/**/*.php', 'themes/**/*.php', 'mysite/**/*.php'];
}

function buildExcludePatterns(options: IndexOptions): string[] {
  if (options.includeFolders.length > 0) {
    return [];
  }
  const exclude = [...options.exclude];
  if (!options.includeVendor) {
    exclude.push('**/vendor/**');
  }
  return exclude;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
