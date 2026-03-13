/**
 * definitionProvider.ts
 *
 * VS Code definition provider for SilverStripe template files.
 *
 * Implements "Go to Definition" (Cmd+Click) for SilverStripe template variables,
 * resolving them to PHP method or property declarations in the project.
 *
 * Resolution order:
 *   1. If a `<%-- used-by: file.php --%>` directive is present on line 1 of the
 *      template, use ONLY those PHP files for the lookup.
 *   2. Otherwise, attempt to infer the PHP class from the template file path and
 *      search the class hierarchy in the index.
 *   3. If no direct match is found, collect all matching members across the
 *      entire index and show them as VS Code references.
 *   4. If nothing is found, show an informational message.
 *
 * Special cases:
 *   - `$Layout` → navigates to the corresponding `Layout/ClassName.ss` template.
 *   - Chained variables (e.g. `$Page.Title`) → resolves the segment under the cursor.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import type { PhpIndex, PhpMember } from '../indexer/phpIndexer';
import {
  getMembersInHierarchy,
  findAllMemberMatches,
  parsePhpContent,
} from '../indexer/phpIndexer';
import {
  parseUsedByDirective,
  resolveClassCandidates,
  resolveUsedByPaths,
} from '../indexer/ssClassResolver';
import { logDebug, logError, logWarn } from '../logger';

/** Matches a SilverStripe variable (with optional chained segments). */
const SS_VARIABLE_RE =
  /\$(?:[A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*(?:\([^)]*\))?))*(?:\([^)]*\))?)/g;

/**
 * Matches a bare (non-`$`-prefixed) identifier that is the first expression
 * inside a block tag, e.g. `<% if Foo %>` or `<% loop Items %>`.
 * Group 1 captures the identifier name; the match index of group 1 is the
 * start of the clickable word.
 */
const SS_BARE_BLOCK_VAR_RE =
  /<%-?\s*(?:if|loop|with|cached|else_if|uncached)\s+(?!\$)([A-Za-z_]\w*)/g;

/** Matches a single identifier segment (used to find the segment under the cursor). */
const IDENTIFIER_RE = /[A-Za-z_]\w*/;

/**
 * Matches `<% include TemplateName %>` or `<% include Namespace\\TemplateName %>`.
 * Group 1 captures the template name (possibly with backslash/slash namespace separator).
 */
const INCLUDE_RE = /<%\s*include\s+([\w\\/]+)/g;

const INDEX_CONFIG_SECTION = 'silverstripe.index';
const INDEX_ENABLE_ACTION = 'Enable indexing';
const INDEX_WARNING_COOLDOWN_MS = 5000;
let lastIndexWarningAt = 0;

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Register the definition provider for `silverstripe` documents.
 *
 * @param context - The VS Code extension context.
 * @param getIndex - A function that returns the current {@link PhpIndex}, or
 *   `null` if indexing is disabled or not yet complete.
 */
export function registerDefinitionSupport(
  context: vscode.ExtensionContext,
  getIndex: () => PhpIndex | null
): void {
  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(
      { language: 'silverstripe' },
      {
        async provideDefinition(
          document: vscode.TextDocument,
          position: vscode.Position
        ): Promise<vscode.Definition | vscode.LocationLink[] | null | undefined> {
          try {
            return await provideDefinition(document, position, getIndex);
          } catch (error) {
            logError('Definition provider failed.', error, {
              filePath: document.uri.fsPath,
              line: position.line,
              character: position.character,
            });
            return undefined;
          }
        },
      }
    )
  );
}

// ─── Core resolution logic ────────────────────────────────────────────────────

async function provideDefinition(
  document: vscode.TextDocument,
  position: vscode.Position,
  getIndex: () => PhpIndex | null
): Promise<vscode.Definition | vscode.LocationLink[] | null | undefined> {
  const index = getIndex();
  logDebug('Resolving definition request.', {
    filePath: document.uri.fsPath,
    line: position.line,
    character: position.character,
  });

  if (index === null) {
    const indexingEnabled =
      vscode.workspace
        .getConfiguration(INDEX_CONFIG_SECTION)
        .get<boolean | null>('enabled', null) === true;

    if (!indexingEnabled) {
      if (shouldShowIndexDisabledWarning(document, position)) {
        const answer = await vscode.window.showWarningMessage(
          'SilverStripe indexing is disabled. Go to Definition requires indexing to be enabled.',
          INDEX_ENABLE_ACTION
        );
        if (answer === INDEX_ENABLE_ACTION) {
          await vscode.commands.executeCommand('silverstripe.reindexProject');
        }
      }
    }

    logDebug('Definition request skipped because index is unavailable.', {
      filePath: document.uri.fsPath,
      indexingEnabled,
    });

    // Return undefined so VS Code shows its standard "No definition found"
    // message rather than nothing at all.
    return undefined;
  }

  const source = document.getText();
  const workspaceFolders = vscode.workspace.workspaceFolders ?? [];

  // ── Special case: <% include TemplateName %> ──────────────────────────────
  const includeName = getIncludeAtPosition(document, position, source);
  if (includeName !== null) {
    logDebug('Resolving include template definition.', {
      filePath: document.uri.fsPath,
      includeName,
    });
    return resolveIncludeTemplate(includeName);
  }

  const variableInfo = getVariableAtPosition(document, position, source);

  if (!variableInfo) {
    logDebug('No SilverStripe variable found at definition request position.', {
      filePath: document.uri.fsPath,
      line: position.line,
      character: position.character,
    });
    return undefined;
  }

  logDebug('Resolved SilverStripe variable at definition position.', {
    filePath: document.uri.fsPath,
    expression: variableInfo.fullExpression,
    segment: variableInfo.segmentName,
    segmentIndex: variableInfo.segmentIndex,
  });

  // ── Special case: $Layout navigates to the Layout template file ───────────
  if (variableInfo.segmentName === 'Layout') {
    return resolveLayoutVariable(document);
  }

  const usedByPaths = parseUsedByDirective(source);

  // ── Step 1 / 3: Use `used-by` directive when present ─────────────────────
  if (usedByPaths.length > 0) {
    logDebug('Attempting used-by scoped definition lookup.', {
      filePath: document.uri.fsPath,
      usedByPathCount: usedByPaths.length,
    });
    const resolvedPhpPaths = resolveUsedByPaths(
      usedByPaths,
      document.uri.fsPath,
      workspaceFolders
    );
    const locations = await findInFiles(resolvedPhpPaths, variableInfo.segmentName, index);
    if (locations.length > 0) {
      logDebug('Resolved definition via used-by directive.', {
        filePath: document.uri.fsPath,
        locationCount: locations.length,
      });
      return locations.length === 1 ? locations[0] : locations;
    }
    logDebug('No definition found in used-by scoped files.', {
      filePath: document.uri.fsPath,
      resolvedPathCount: resolvedPhpPaths.length,
    });
    return undefined;
  }

  // ── Step 2: Infer class from template path, search hierarchy ─────────────
  const candidates = resolveClassCandidates(document.uri.fsPath, workspaceFolders);
  logDebug('Resolved class candidates for definition lookup.', {
    filePath: document.uri.fsPath,
    candidateCount: candidates.length,
  });

  // ── Step 2a: For chained variables, walk the type chain ───────────────────
  // e.g. for `$Page.Title` with cursor on `Title`, first resolve `Page` to its
  // return type (e.g. `SiteTree`), then look up `Title` in that type's hierarchy.
  if (variableInfo.segmentIndex > 0) {
    const chainResult = resolveChainedDefinition(
      variableInfo.segments,
      variableInfo.segmentIndex,
      variableInfo.segmentName,
      index,
      candidates
    );
    if (chainResult !== undefined) {
      logDebug('Resolved definition via chained variable lookup.', {
        filePath: document.uri.fsPath,
      });
      return chainResult;
    }
    // Chain resolution failed (ambiguous/unknown type) — fall through to global search.
  }

  for (const fqcn of candidates) {
    const members = getMembersInHierarchy(index, fqcn);
    const match = findBestMember(members, variableInfo.segmentName);
    if (match) {
      logDebug('Resolved definition via class hierarchy lookup.', {
        filePath: document.uri.fsPath,
        matchedClass: fqcn,
      });
      return memberToLocation(match);
    }
  }

  // ── Step 3: Fallback — all matching members across the index ─────────────
  const allMatches = findAllMemberMatches(index, variableInfo.segmentName);
  if (allMatches.length > 0) {
    logDebug('Resolved definition via global fallback search.', {
      filePath: document.uri.fsPath,
      locationCount: allMatches.length,
    });
    return allMatches.map(memberToLocation);
  }

  // ── Step 4: Nothing found ─────────────────────────────────────────────────
  logDebug('No definition target found for variable.', {
    filePath: document.uri.fsPath,
    segment: variableInfo.segmentName,
  });
  return undefined;
}

/**
 * Heuristic to avoid warning spam from hover/linkification probes:
 * show the disabled-index warning only when the definition request is on the
 * active cursor/selection and respect a short cooldown.
 */
function shouldShowIndexDisabledWarning(
  document: vscode.TextDocument,
  position: vscode.Position
): boolean {
  const now = Date.now();
  if (now - lastIndexWarningAt < INDEX_WARNING_COOLDOWN_MS) {
    return false;
  }

  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return false;
  }

  if (editor.document.uri.toString() !== document.uri.toString()) {
    return false;
  }

  // Real navigation attempts typically target the current cursor/selection.
  if (!editor.selection.contains(position)) {
    return false;
  }

  lastIndexWarningAt = now;
  return true;
}

// ─── Variable extraction ──────────────────────────────────────────────────────

interface VariableInfo {
  /** The full variable expression, e.g. `$Page.Title`. */
  fullExpression: string;
  /** The identifier segment under the cursor, e.g. `Title`. */
  segmentName: string;
  /**
   * 0-based index of the cursor segment within the chain.
   * 0 means the root (e.g. `Page` in `$Page.Title`).
   */
  segmentIndex: number;
  /** All identifier segments in order, e.g. `['Page', 'Title']`. */
  segments: string[];
  /** The range of the full expression in the document. */
  expressionRange: vscode.Range;
}

/**
 * Find the SilverStripe variable expression that contains `position`, and
 * identify which segment the cursor is on.
 *
 * Handles two forms:
 * 1. `$Variable` / `$Chain.Segment` — standard dollar-prefixed variables.
 * 2. `<% if Var %>` / `<% loop Items %>` — bare identifiers inside block tags
 *    (no `$`).  These are legacy/incorrect syntax but are still navigable.
 */
function getVariableAtPosition(
  document: vscode.TextDocument,
  position: vscode.Position,
  source: string
): VariableInfo | null {
  const offset = document.offsetAt(position);

  // ── Pass 1: dollar-prefixed variables ($Foo, $Page.Title, …) ─────────────
  SS_VARIABLE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = SS_VARIABLE_RE.exec(source)) !== null) {
    const start = match.index;
    const end = start + match[0].length;

    if (offset < start || offset > end) {
      continue;
    }

    const fullExpression = match[0];
    const expressionRange = new vscode.Range(
      document.positionAt(start),
      document.positionAt(end)
    );

    // Find which segment the cursor is on.
    const localOffset = offset - start;
    const segmentResult = getSegmentAtOffset(fullExpression, localOffset);

    if (!segmentResult) {
      return null;
    }

    return {
      fullExpression,
      segmentName: segmentResult.name,
      segmentIndex: segmentResult.index,
      segments: segmentResult.allSegments,
      expressionRange,
    };
  }

  // ── Pass 2: bare identifiers inside block tags (<% if Foo %>, …) ─────────
  SS_BARE_BLOCK_VAR_RE.lastIndex = 0;

  while ((match = SS_BARE_BLOCK_VAR_RE.exec(source)) !== null) {
    // The identifier (group 1) starts at the end of the full match minus the
    // length of the captured name.
    const nameStart = match.index + match[0].length - match[1].length;
    const nameEnd = nameStart + match[1].length;

    if (offset < nameStart || offset > nameEnd) {
      continue;
    }

    const name = match[1];
    return {
      fullExpression: name,
      segmentName: name,
      segmentIndex: 0,
      segments: [name],
      expressionRange: new vscode.Range(
        document.positionAt(nameStart),
        document.positionAt(nameEnd)
      ),
    };
  }

  return null;
}

interface SegmentResult {
  name: string;
  index: number;
  allSegments: string[];
}

/**
 * Given a full variable expression like `$Page.Title.Method` and a cursor
 * offset within that string, return the identifier segment under the cursor,
 * its index in the chain, and all segments.
 */
function getSegmentAtOffset(expression: string, localOffset: number): SegmentResult | null {
  // Strip leading `$`.
  const withoutDollar = expression.startsWith('$') ? expression.slice(1) : expression;
  const adjustedOffset = expression.startsWith('$') ? localOffset - 1 : localOffset;

  const rawSegments = withoutDollar.split('.');
  const allSegments: string[] = rawSegments.map((s) => {
    const m = IDENTIFIER_RE.exec(s);
    return m ? m[0] : s;
  });

  // Split by `.` and find which segment the offset falls into.
  let pos = 0;
  for (let i = 0; i < rawSegments.length; i++) {
    const segment = rawSegments[i];
    const segEnd = pos + segment.length;
    if (adjustedOffset >= pos && adjustedOffset <= segEnd) {
      // Return just the identifier part (strip any argument list).
      const identMatch = IDENTIFIER_RE.exec(segment);
      return identMatch ? { name: identMatch[0], index: i, allSegments } : null;
    }
    pos = segEnd + 1; // +1 for the `.`
  }

  return null;
}

// ─── Include-tag resolution ───────────────────────────────────────────────────

/**
 * Parse a chained variable expression (e.g. `$Page.Title`) and identify the
 * segment at `localOffset` bytes from the start of the expression string.
 *
 * This is the pure, VS Code-free variant of `getSegmentAtOffset`.
 * Intended for unit tests and internal helpers that work on raw strings.
 *
 * @returns `null` when the offset doesn't land on a valid identifier.
 */
export function splitExpression(
  expression: string,
  localOffset: number
): { name: string; index: number; allSegments: string[] } | null {
  return getSegmentAtOffset(expression, localOffset);
}

/**
 * Return the include-template name when the cursor is inside an
 * `<% include TemplateName %>` tag, or `null` if the cursor is elsewhere.
 */
function getIncludeAtPosition(
  document: vscode.TextDocument,
  position: vscode.Position,
  source: string
): string | null {
  const offset = document.offsetAt(position);
  INCLUDE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INCLUDE_RE.exec(source)) !== null) {
    // The name begins after `<% include ` in the match.
    const nameStart = match.index + match[0].length - match[1].length;
    const nameEnd = nameStart + match[1].length;
    if (offset >= nameStart && offset <= nameEnd) {
      return match[1];
    }
  }

  return null;
}

/**
 * Given a SilverStripe include template name (e.g. `MyInclude` or
 * `MyModule\\MyInclude`) locate the corresponding `.ss` file(s).
 *
 * SilverStripe searches (in order):
 *  1. `<module>/templates/<Namespace>/Includes/<TemplateName>.ss`
 *  2. `<module>/templates/<Namespace>/<TemplateName>.ss`
 *  3. Any `.ss` file whose last two path segments are
 *     `Includes/<TemplateName>.ss` (broad fallback).
 */
async function resolveIncludeTemplate(
  templateName: string
): Promise<vscode.Definition | undefined> {
  // Normalise namespace separator: `Foo\\Bar` → `Foo/Bar`
  const normalised = templateName.replace(/\\/g, '/');
  const parts = normalised.split('/');
  const baseName = parts[parts.length - 1];
  const nsPrefix = parts.length > 1 ? parts.slice(0, -1).join('/') + '/' : '';

  // Build candidate glob patterns.
  const globs: string[] = [
    `**/${nsPrefix}Includes/${baseName}.ss`,
    `**/${nsPrefix}${baseName}.ss`,
  ];

  const results: vscode.Location[] = [];

  for (const glob of globs) {
    const uris = await vscode.workspace.findFiles(glob, '**/vendor/**', 20);
    for (const uri of uris) {
      results.push(new vscode.Location(uri, new vscode.Position(0, 0)));
    }
    if (results.length > 0) {
      break; // Prefer the more specific pattern
    }
  }

  if (results.length === 0) {
    vscode.window.showInformationMessage(
      `No template file found for "${templateName}".`
    );
    return undefined;
  }

  return results.length === 1 ? results[0] : results;
}

// ─── Chained variable type resolution ───────────────────────────────────────

/**
 * Attempt to resolve a chained variable definition by walking the type chain.
 *
 * For `$Page.Title` with cursor on `Title` (segmentIndex = 1):
 *  1. Look up `Page` in the initial candidate FQCNs.
 *  2. Read its `returnType` field.
 *  3. Resolve the return type FQCN.
 *  4. Look up `Title` in that type's class hierarchy.
 *
 * Returns `undefined` when resolution is impossible (ambiguous/unknown types),
 * so the caller can fall back to global search.
 *
 * @param segments     - All identifier segments in the chain.
 * @param segmentIndex - 0-based index of the cursor segment.
 * @param segmentName  - The name of the segment under the cursor.
 * @param index        - The PHP project index.
 * @param rootCandidates - FQCNs inferred from the template file path.
 */
function resolveChainedDefinition(
  segments: string[],
  segmentIndex: number,
  segmentName: string,
  index: PhpIndex,
  rootCandidates: string[]
): vscode.Location | vscode.Location[] | undefined {
  // Walk each preceding segment to find the type of the segment BEFORE ours.
  let currentCandidates = rootCandidates;

  for (let i = 0; i < segmentIndex; i++) {
    const seg = segments[i];
    let resolvedFqcn: string | undefined;

    for (const fqcn of currentCandidates) {
      const members = getMembersInHierarchy(index, fqcn);
      const match = findBestMember(members, seg);
      if (match?.returnType) {
        resolvedFqcn = resolveTypeFqcn(match.returnType, index);
        if (resolvedFqcn) {
          break;
        }
      }
    }

    if (!resolvedFqcn) {
      // Cannot determine type at this step — fall back to caller.
      return undefined;
    }

    currentCandidates = [resolvedFqcn];
  }

  // Now look up segmentName in the resolved type.
  for (const fqcn of currentCandidates) {
    const members = getMembersInHierarchy(index, fqcn);
    const match = findBestMember(members, segmentName);
    if (match) {
      return memberToLocation(match);
    }
  }

  // Type chain was resolved but member not found — return undefined so the
  // caller does NOT fall through to global search (that would be misleading).
  return undefined;
}

/**
 * Resolve a PHP class name (possibly unqualified) to a FQCN present in the
 * index.  Returns `undefined` if the type cannot be found.
 */
function resolveTypeFqcn(typeName: string, index: PhpIndex): string | undefined {
  // Exact FQCN match.
  if (index.byFqcn.has(typeName)) {
    return typeName;
  }
  // Strip leading backslash.
  const bare = typeName.replace(/^\\/, '');
  if (index.byFqcn.has(bare)) {
    return bare;
  }
  // Short name — use first match (most projects don't have name collisions).
  const byShort = index.byShortName.get(bare);
  if (byShort && byShort.length === 1) {
    return byShort[0].fqcn;
  }
  return undefined;
}

// ─── Member lookup helpers ────────────────────────────────────────────────────

/**
 * Find the best-matching PHP member for a template variable name, following
 * SilverStripe's actual `ModelData::obj()` / `__get()` resolution order: *
 *   1. `$Foo` property  — exact name match (case-insensitive)
 *   2. `foo()` method   — exact name match (case-insensitive)
 *   3. `getFoo()` method — getter prefix
 *   4. `isFoo()` / `hasFoo()` — boolean accessor conventions
 *
 * When a variable is navigated via Cmd+Click the user almost certainly wants
 * the *first* thing SilverStripe would resolve to, so we mirror that order.
 */
export function findBestMember(members: PhpMember[], variableName: string): PhpMember | null {
  const lower = variableName.toLowerCase();

  // Priority 1: $Foo property — SilverStripe checks the object property first.
  const property = members.find(
    (m) => m.kind === 'property' && m.name.toLowerCase() === lower
  );
  if (property) { return property; }

  // Priority 2: foo() method — exact name match (no prefix).
  const directMethod = members.find(
    (m) => m.kind === 'method' && m.name.toLowerCase() === lower
  );
  if (directMethod) { return directMethod; }

  // Priority 3: getFoo() — the getter convention.
  const getter = members.find(
    (m) => m.kind === 'method' && m.name.toLowerCase() === `get${lower}`
  );
  if (getter) { return getter; }

  // Priority 4: isFoo() / hasFoo() — boolean accessor conventions.
  const boolMethod = members.find(
    (m) =>
      m.kind === 'method' &&
      (m.name.toLowerCase() === `is${lower}` || m.name.toLowerCase() === `has${lower}`)
  );
  return boolMethod ?? null;
}

/** Convert a {@link PhpMember} to a VS Code {@link vscode.Location}. */
function memberToLocation(member: PhpMember): vscode.Location {
  const uri = vscode.Uri.file(member.filePath);
  const pos = new vscode.Position(member.line, member.character);
  return new vscode.Location(uri, pos);
}

// ─── used-by file search ──────────────────────────────────────────────────────

/**
 * Search a list of specific PHP files for a member matching `variableName`.
 * Files are parsed on-demand from disk (they may not be in the index yet if
 * they are in a `vendor/` path excluded from the general scan).
 */
async function findInFiles(
  filePaths: string[],
  variableName: string,
  index: PhpIndex
): Promise<vscode.Location[]> {
  const lower = variableName.toLowerCase();
  const results: vscode.Location[] = [];

  for (const filePath of filePaths) {
    // First try the in-memory index for faster lookup.
    for (const classInfo of index.byFqcn.values()) {
      if (classInfo.filePath !== filePath) {
        continue;
      }
      // Also walk hierarchy for this class.
      const members = getMembersInHierarchy(index, classInfo.fqcn);
      const match = findBestMember(members, variableName);
      if (match) {
        results.push(memberToLocation(match));
      }
    }

    if (results.length > 0) {
      continue;
    }

    // Fallback: parse the file fresh from disk.
    try {
      const content = await fs.promises.readFile(filePath, 'utf-8');
      const classInfo = parsePhpContent(content, filePath);
      if (classInfo) {
        const match = findBestMember(classInfo.members, variableName);
        if (match) {
          results.push(memberToLocation(match));
        }
        // Also check relations.
        for (const [relName] of classInfo.relations) {
          if (relName.toLowerCase() === lower) {
            const uri = vscode.Uri.file(filePath);
            const pos = new vscode.Position(classInfo.line, 0);
            results.push(new vscode.Location(uri, pos));
          }
        }
      }
    } catch {
      // File unreadable — skip.
      logWarn('Skipping unreadable PHP file during used-by lookup.', { filePath });
    }
  }

  return results;
}

// ─── $Layout resolution ───────────────────────────────────────────────────────

/**
 * For the magic `$Layout` variable, navigate to the corresponding child
 * `Layout/ClassName.ss` template file based on the current template's path.
 */
async function resolveLayoutVariable(
  document: vscode.TextDocument
): Promise<vscode.Definition | undefined> {
  // The current template is the *parent* (e.g. `templates/Page.ss`).
  // We want to go to `templates/Layout/Page.ss`.
  const layoutCandidates = await findLayoutChildTemplates(document.uri.fsPath);

  if (layoutCandidates.length === 0) {
    logDebug('No layout child template found for $Layout lookup.', {
      templatePath: document.uri.fsPath,
    });
    vscode.window.showInformationMessage(
      'No Layout child template found for this template.'
    );
    return undefined;
  }

  if (layoutCandidates.length === 1) {
    return new vscode.Location(vscode.Uri.file(layoutCandidates[0]), new vscode.Position(0, 0));
  }

  return layoutCandidates.map(
    (p) => new vscode.Location(vscode.Uri.file(p), new vscode.Position(0, 0))
  );
}

/**
 * Given the path to a parent template (e.g. `templates/Page.ss`), find all
 * existing `Layout/ClassName.ss` sibling templates that could be injected via
 * `$Layout`.
 */
async function findLayoutChildTemplates(
  templatePath: string
): Promise<string[]> {
  const dir = path.dirname(templatePath);
  const filename = path.basename(templatePath);
  const layoutDir = path.join(dir, 'Layout');

  try {
    const entries = await fs.promises.readdir(layoutDir);
    return entries
      .filter((e) => e === filename || e.replace(/\.ss$/i, '') === filename.replace(/\.ss$/i, ''))
      .map((e) => path.join(layoutDir, e))
      .filter((p) => {
        try { return fs.statSync(p).isFile(); } catch { return false; }
      });
  } catch {
    logWarn('Failed to scan layout directory for $Layout lookup.', {
      templatePath,
      layoutDir,
    });
    return [];
  }
}
