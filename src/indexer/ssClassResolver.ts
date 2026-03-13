/**
 * ssClassResolver.ts
 *
 * Resolves a SilverStripe template file path to one or more candidate PHP
 * class FQCNs, following SilverStripe's template naming conventions.
 *
 * Template → class mapping rules (SilverStripe 5/6):
 *
 *   templates/ClassName.ss                      → ClassName
 *   templates/App/Model/ClassName.ss            → App\Model\ClassName
 *   templates/Layout/ClassName.ss               → ClassName  (type folder stripped)
 *   templates/Includes/ClassName.ss             → ClassName  (type folder stripped)
 *   templates/App/Model/Layout/ClassName.ss     → App\Model\ClassName
 *   themes/mytheme/templates/...                → same rules, theme root stripped
 *
 * When a `<%-- used-by: ... --%>` directive is present on line 1, it takes
 * priority and the listed file paths are used directly.
 */

import * as path from 'path';
import * as fs from 'fs';
import * as vscode from 'vscode';

/** The "type" folders that SilverStripe strips when resolving class names. */
const TYPE_FOLDERS = new Set(['Layout', 'Includes', 'Email', 'Admin']);

/** Pattern for the used-by directive on line 1. */
const USED_BY_RE = /^<%--\s*used-by\s*:\s*([^-]+)--%>/;

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Read the first line of a template file and extract any `used-by` file paths.
 *
 * @param documentText - The full text of the `.ss` template file.
 * @returns An array of workspace-relative or absolute file paths listed in the
 *   `used-by` directive, or an empty array if no directive is present.
 */
export function parseUsedByDirective(documentText: string): string[] {
  const firstLine = documentText.split('\n')[0] ?? '';
  const match = USED_BY_RE.exec(firstLine);
  if (!match) {
    return [];
  }
  return match[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Given a template file path, produce an ordered list of candidate PHP class
 * FQCNs that could be rendering this template, from most specific to least.
 *
 * @param templatePath - The absolute path to the `.ss` template file.
 * @param workspaceFolders - VS Code workspace folder roots.
 * @returns An ordered array of candidate FQCNs.
 */
export function resolveClassCandidates(
  templatePath: string,
  workspaceFolders: readonly vscode.WorkspaceFolder[]
): string[] {
  const templateRoot = findTemplateRoot(templatePath, workspaceFolders);
  if (!templateRoot) {
    return [];
  }

  // Get the path relative to the `templates/` directory.
  const relPath = path.relative(templateRoot, templatePath);
  // Remove the `.ss` extension.
  const withoutExt = relPath.replace(/\.ss$/i, '');
  // Normalise to forward slashes.
  const normalized = withoutExt.replace(/\\/g, '/');

  const segments = normalized.split('/');

  return buildCandidates(segments);
}

/**
 * Resolve `used-by` path strings (possibly relative or workspace-relative)
 * to absolute file paths.
 *
 * @param usedByPaths   - Raw path strings from the directive.
 * @param templatePath  - The absolute path to the template file (for relative resolution).
 * @param workspaceFolders - VS Code workspace folder roots.
 * @returns Resolved absolute paths that exist on disk.
 */
export function resolveUsedByPaths(
  usedByPaths: string[],
  templatePath: string,
  workspaceFolders: readonly vscode.WorkspaceFolder[]
): string[] {
  const templateDir = path.dirname(templatePath);
  const wsRoots = workspaceFolders.map((f) => f.uri.fsPath);

  return usedByPaths.flatMap((p) => {
    const candidates = [
      // Relative to the template file.
      path.resolve(templateDir, p),
      // Relative to each workspace root.
      ...wsRoots.map((root) => path.resolve(root, p)),
    ];
    const found = candidates.find((c) => {
      try { return fs.existsSync(c); } catch { return false; }
    });
    return found ? [found] : [];
  });
}

/**
 * Given a template file path, check if it maps to a `$Layout` child template
 * and return the corresponding template paths that would inject it.
 *
 * For `templates/Layout/Page.ss`, the parent template is `templates/Page.ss`.
 * Returns an empty array if the template is not inside a `Layout/` type folder.
 */
export function findLayoutParentTemplatePaths(
  templatePath: string,
  workspaceFolders: readonly vscode.WorkspaceFolder[]
): string[] {
  const templateRoot = findTemplateRoot(templatePath, workspaceFolders);
  if (!templateRoot) {
    return [];
  }

  const relPath = path.relative(templateRoot, templatePath);
  const segments = relPath.split(path.sep);

  // Check if there is a `Layout` type folder in the path.
  const layoutIdx = segments.findIndex((s) => s === 'Layout');
  if (layoutIdx < 0) {
    return [];
  }

  // Build the sibling template path (remove the `Layout` segment).
  const parentSegments = [...segments.slice(0, layoutIdx), ...segments.slice(layoutIdx + 1)];
  const parentRelPath = parentSegments.join(path.sep);

  return [path.join(templateRoot, parentRelPath)];
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Find the `templates/` directory that contains the given template file by
 * walking up its directory tree.
 */
function findTemplateRoot(
  templatePath: string,
  workspaceFolders: readonly vscode.WorkspaceFolder[]
): string | null {
  // Search up from the template file for a `templates` directory ancestor.
  let dir = path.dirname(templatePath);
  const wsRoots = workspaceFolders.map((f) => f.uri.fsPath);

  while (true) {
    const base = path.basename(dir);
    if (base === 'templates') {
      return dir;
    }

    const parent = path.dirname(dir);
    // Stop at workspace root or filesystem root.
    if (parent === dir || wsRoots.some((r) => dir === r)) {
      break;
    }
    dir = parent;
  }

  return null;
}

/**
 * Build ordered FQCN candidates from the path segments relative to `templates/`.
 *
 * Examples:
 *   ['Page']                          → ['Page']
 *   ['App', 'Model', 'MyModel']       → ['App\\Model\\MyModel']
 *   ['Layout', 'Page']                → ['Page']
 *   ['App', 'Model', 'Layout', 'Page'] → ['App\\Model\\Page']
 */
function buildCandidates(segments: string[]): string[] {
  const candidates: string[] = [];

  // Strip leading type folders (Layout, Includes, etc.).
  const stripped = stripTypeFolders(segments);

  if (stripped.length === 0) {
    return candidates;
  }

  // Primary candidate: join remaining segments with backslash namespace separator.
  const primary = stripped.join('\\');
  candidates.push(primary);

  // Also add just the final segment as a short-name fallback.
  const shortName = stripped[stripped.length - 1];
  if (shortName !== primary) {
    candidates.push(shortName);
  }

  return candidates;
}

/**
 * Remove type-folder segments (Layout, Includes, etc.) from path segments.
 * Type folders may appear at the beginning OR sandwiched between namespace
 * segments (e.g. `App/Model/Layout/ClassName`).
 */
function stripTypeFolders(segments: string[]): string[] {
  return segments.filter((s) => !TYPE_FOLDERS.has(s));
}
