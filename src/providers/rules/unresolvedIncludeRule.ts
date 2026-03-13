/**
 * unresolvedIncludeRule.ts  —  SS_W002
 *
 * Warns when an `<% include TemplateName %>` tag references a template file
 * that cannot be resolved to an existing `.ss` file on disk.
 *
 * **SilverStripe include resolution rules (from the official docs):**
 * An additional `Includes/` directory is inserted just prior to the filename
 * when searching for included templates.  Both the namespaced and simple
 * forms are supported:
 *
 * ```
 * <% include SideBar %>
 *   → templates/Includes/SideBar.ss        (primary)
 *   → templates/SideBar.ss                 (fallback)
 *
 * <% include MyNamespace/SideBar %>
 *   → templates/MyNamespace/Includes/SideBar.ss   (primary)
 *   → templates/MyNamespace/SideBar.ss             (fallback)
 * ```
 *
 * The rule scans all `templates/` directories found within the workspace
 * roots (depth-limited to avoid scanning large trees) and reports any
 * include tags whose template file cannot be located in any of them.
 *
 * When no workspace is open or no `templates/` directory can be found,
 * the rule emits nothing (avoids false positives in single-file mode).
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { isIgnored, type IgnoreMap } from './ignoreDirectives';
import { maskCommentsPreservingOffsets } from './commentMasking';
import { DIAGNOSTIC_SOURCE, type DiagnosticRule } from './types';

/** Diagnostic code emitted by this rule. */
export const CODE_UNRESOLVED_INCLUDE = 'SS_W002';

/**
 * Matches `<% include TemplateName %>` or `<% include Namespace\\TemplateName %>`.
 * Group 1 captures the template name (with optional namespace using `/` or `\`).
 */
const INCLUDE_TAG_RE = /<%\s*include\s+([\w\\/]+)/g;

/** Directories to skip entirely when scanning for `templates/` dirs. */
const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'cache', '.cache', 'public', 'dist']);

// ─── Public pure types ────────────────────────────────────────────────────────

/**
 * A single unresolved-include finding produced by {@link detectUnresolvedIncludes}.
 * Independent of VS Code types so it can be used in unit tests without a
 * running extension host.
 */
export interface UnresolvedIncludeIssue {
  /** The template name as written in the source (e.g. `'SideBar'` or `'MyNS/SideBar'`). */
  templateName: string;
  /** 0-based line number of the include tag in the source. */
  line: number;
  /** 0-based character offset of the first character of `templateName` in the source. */
  charOffset: number;
}

// ─── Pure helpers ─────────────────────────────────────────────────────────────

/**
 * Compute the 0-based line number for a given character offset in `source`.
 */
function lineAtOffset(source: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset; i++) {
    if (source[i] === '\n') { line++; }
  }
  return line;
}

/**
 * Build the ordered list of candidate paths **relative to a `templates/`
 * directory** for resolving the given include template name.
 *
 * SilverStripe inserts an `Includes/` segment just before the base name:
 *
 * - `'SideBar'` → `['Includes/SideBar.ss', 'SideBar.ss']`
 * - `'MyNS/SideBar'` → `['MyNS/Includes/SideBar.ss', 'MyNS/SideBar.ss']`
 *
 * @param templateName - The raw template name from the include tag (may
 *   contain `/` or `\` namespace separators).
 * @returns Ordered array of relative candidate paths (most specific first).
 */
export function buildIncludeCandidatePaths(templateName: string): string[] {
  // Normalise backslash namespace separators to forward-slash.
  const normalised = templateName.replace(/\\/g, '/');
  const parts = normalised.split('/');
  const baseName = parts[parts.length - 1];
  const nsPrefix = parts.length > 1 ? parts.slice(0, -1).join('/') + '/' : '';

  return [
    path.join(...(nsPrefix ? [nsPrefix] : []), 'Includes', `${baseName}.ss`),
    path.join(...(nsPrefix ? [nsPrefix] : []), `${baseName}.ss`),
  ];
}

/**
 * Determine whether `templateName` can be resolved to an existing `.ss` file
 * within any of the provided `templates/` directories.
 *
 * @param templateName  - The raw template name from the include tag.
 * @param templateDirs  - Absolute paths of discovered `templates/` directories.
 * @param checkExists   - Callback that returns `true` when a path exists on disk.
 * @returns `true` if at least one candidate file was found; `false` otherwise.
 */
export function canResolveInclude(
  templateName: string,
  templateDirs: string[],
  checkExists: (absPath: string) => boolean
): boolean {
  const candidates = buildIncludeCandidatePaths(templateName);
  for (const dir of templateDirs) {
    for (const candidate of candidates) {
      if (checkExists(path.join(dir, candidate))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Pure detector — scans `source` for `<% include … %>` tags and returns a
 * finding for each one that cannot be resolved to a file in `templateDirs`.
 *
 * No VS Code types are used here; this function is safe to call in unit tests
 * without a running extension host.
 *
 * Template comments (`<%-- … --%>`) and HTML comments (`<!-- … -->`) are
 * masked before scanning so `<% include %>` tags inside comments are never
 * flagged.
 *
 * @param source       - The full text of the `.ss` document.
 * @param templateDirs - Absolute paths of `templates/` directories to search.
 * @param checkExists  - Callback that returns `true` when an absolute path exists.
 * @param ignoreMap    - Pre-built suppression state for the current document.
 * @returns Array of {@link UnresolvedIncludeIssue} findings (may be empty).
 */
export function detectUnresolvedIncludes(
  source: string,
  templateDirs: string[],
  checkExists: (absPath: string) => boolean,
  ignoreMap: IgnoreMap
): UnresolvedIncludeIssue[] {
  // If there are no template directories to search, skip the check entirely to
  // avoid false positives in single-file mode or brand-new projects.
  if (templateDirs.length === 0) {
    return [];
  }

  // Hide include tags that appear inside template comments (<%-- … --%>) so
  // they are not reported as unresolved.  Offsets are preserved because each
  // character is replaced 1-to-1 with a space.
  const scanSource = maskCommentsPreservingOffsets(source);

  const issues: UnresolvedIncludeIssue[] = [];
  INCLUDE_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INCLUDE_TAG_RE.exec(scanSource)) !== null) {
    const templateName = match[1];
    // The name begins at the end of the full match string.
    const nameOffset = match.index + match[0].length - templateName.length;
    const line = lineAtOffset(source, nameOffset);

    if (isIgnored(line, ignoreMap)) { continue; }

    if (!canResolveInclude(templateName, templateDirs, checkExists)) {
      issues.push({ templateName, line, charOffset: nameOffset });
    }
  }

  return issues;
}

// ─── Filesystem helpers ───────────────────────────────────────────────────────

/**
 * Recursively scan `rootDir` for subdirectories named `templates`, up to
 * `maxDepth` levels deep.  Directories in {@link SKIP_DIRS} are never
 * descended into.
 *
 * @param rootDir  - The directory to start scanning from.
 * @param maxDepth - Maximum recursion depth (default: 3).
 * @returns Absolute paths of all `templates/` directories found.
 */
export function findTemplateDirsSync(rootDir: string, maxDepth = 3): string[] {
  const results: string[] = [];

  function scan(dir: string, depth: number): void {
    if (depth > maxDepth) { return; }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) { continue; }
      if (entry.name === 'templates') {
        results.push(path.join(dir, entry.name));
      } else if (!SKIP_DIRS.has(entry.name)) {
        scan(path.join(dir, entry.name), depth + 1);
      }
    }
  }

  scan(rootDir, 0);
  return results;
}

// ─── Templates-dir cache ──────────────────────────────────────────────────────

/** Cache TTL in milliseconds (30 seconds). */
const CACHE_TTL_MS = 30_000;

interface CacheEntry {
  dirs: string[];
  ts: number;
}

const templateDirCache = new Map<string, CacheEntry>();

function getTemplateDirsCached(workspaceRoot: string): string[] {
  const now = Date.now();
  const cached = templateDirCache.get(workspaceRoot);
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    return cached.dirs;
  }
  const dirs = findTemplateDirsSync(workspaceRoot);
  templateDirCache.set(workspaceRoot, { dirs, ts: now });
  return dirs;
}

// ─── DiagnosticRule implementation ───────────────────────────────────────────

/**
 * {@link DiagnosticRule} implementation for SS_W002 (unresolved include template).
 *
 * For each `<% include TemplateName %>` tag in the document, checks whether
 * the named template file exists anywhere under a `templates/` directory in
 * the workspace.  When no `templates/` directory is found (single-file mode or
 * an unrecognised project layout) the rule emits nothing.
 */
export const unresolvedIncludeRule: DiagnosticRule = {
  code: CODE_UNRESOLVED_INCLUDE,

  collect({ source, document, ignoreMap, out }) {
    const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
    if (workspaceFolders.length === 0) { return; }

    const templateDirs = workspaceFolders.flatMap((f) =>
      getTemplateDirsCached(f.uri.fsPath)
    );

    const issues = detectUnresolvedIncludes(
      source,
      templateDirs,
      (p) => {
        try { return fs.existsSync(p); } catch { return false; }
      },
      ignoreMap
    );

    for (const issue of issues) {
      const startPos = document.positionAt(issue.charOffset);
      const endPos = document.positionAt(issue.charOffset + issue.templateName.length);
      const range = new vscode.Range(startPos, endPos);

      const diag = new vscode.Diagnostic(
        range,
        `Include template "${issue.templateName}" could not be resolved to an existing .ss file.`,
        vscode.DiagnosticSeverity.Warning
      );
      diag.code = CODE_UNRESOLVED_INCLUDE;
      diag.source = DIAGNOSTIC_SOURCE;
      out.push(diag);
    }
  },
};
