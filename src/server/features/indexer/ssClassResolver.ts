/**
 * ssClassResolver.ts
 *
 * Resolves a SilverStripe template file path to one or more candidate PHP
 * class FQCNs following SilverStripe's template naming conventions.
 *
 * Template → class mapping rules (SilverStripe 5/6):
 *
 *   templates/ClassName.ss                      → ClassName
 *   templates/App/Model/ClassName.ss            → App\Model\ClassName
 *   templates/Layout/ClassName.ss               → ClassName  (type folder stripped)
 *   templates/Includes/ClassName.ss             → ClassName  (type folder stripped)
 *   templates/App/Model/Layout/ClassName.ss     → App\Model\ClassName
 *   themes/mytheme/templates/...                → same rules, theme root stripped
 */

import * as path from 'path';
import * as fs from 'fs';

/** Type folders SilverStripe strips when resolving class names. */
const TYPE_FOLDERS = new Set(['Layout', 'Includes', 'Email', 'Admin']);

/** Pattern for the used-by directive on line 1. */
const USED_BY_RE = /^<%--\s*used-by\s*:\s*([^-]+)--%>/;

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

export function resolveClassCandidates(
  templatePath: string,
  workspaceFolderPaths: readonly string[]
): string[] {
  const templateRoot = findTemplateRoot(templatePath, workspaceFolderPaths);
  if (!templateRoot) {
    return [];
  }
  const relPath = path.relative(templateRoot, templatePath);
  const withoutExt = relPath.replace(/\.ss$/i, '');
  const normalized = withoutExt.replace(/\\/g, '/');
  const segments = normalized.split('/');
  return buildCandidates(segments);
}

export function resolveUsedByPaths(
  usedByPaths: string[],
  templatePath: string,
  workspaceFolderPaths: readonly string[]
): string[] {
  const templateDir = path.dirname(templatePath);

  return usedByPaths.flatMap((p) => {
    const candidates = [
      path.resolve(templateDir, p),
      ...workspaceFolderPaths.map((root) => path.resolve(root, p)),
    ];
    const found = candidates.find((c) => {
      try {
        return fs.existsSync(c);
      } catch {
        return false;
      }
    });
    return found ? [found] : [];
  });
}

export function findLayoutParentTemplatePaths(
  templatePath: string,
  workspaceFolderPaths: readonly string[]
): string[] {
  const templateRoot = findTemplateRoot(templatePath, workspaceFolderPaths);
  if (!templateRoot) {
    return [];
  }

  const relPath = path.relative(templateRoot, templatePath);
  const segments = relPath.split(path.sep);
  const layoutIdx = segments.findIndex((s) => s === 'Layout');
  if (layoutIdx < 0) {
    return [];
  }

  const parentSegments = [
    ...segments.slice(0, layoutIdx),
    ...segments.slice(layoutIdx + 1),
  ];
  const parentRelPath = parentSegments.join(path.sep);
  return [path.join(templateRoot, parentRelPath)];
}

/* ── internals ───────────────────────────────────────────────────────────── */

function findTemplateRoot(
  templatePath: string,
  workspaceFolderPaths: readonly string[]
): string | null {
  let dir = path.dirname(templatePath);

  while (true) {
    const base = path.basename(dir);
    if (base === 'templates') {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir || workspaceFolderPaths.some((r) => dir === r)) {
      break;
    }
    dir = parent;
  }
  return null;
}

function buildCandidates(segments: string[]): string[] {
  const candidates: string[] = [];
  const stripped = stripTypeFolders(segments);
  if (stripped.length === 0) {
    return candidates;
  }
  const primary = stripped.join('\\');
  candidates.push(primary);
  const shortName = stripped[stripped.length - 1];
  if (shortName !== primary) {
    candidates.push(shortName);
  }
  return candidates;
}

function stripTypeFolders(segments: string[]): string[] {
  return segments.filter((s) => !TYPE_FOLDERS.has(s));
}
