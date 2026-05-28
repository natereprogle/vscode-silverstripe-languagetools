/**
 * unresolvedIncludeRule.ts  —  SS_W002
 *
 * Warns when an `<% include TemplateName %>` tag references a template file
 * that cannot be resolved to an existing `.ss` file in any of the workspace
 * `templates/` directories.
 *
 * SilverStripe inserts an `Includes/` segment just before the base name when
 * resolving templates:
 *
 *   <% include SideBar %>
 *     → templates/Includes/SideBar.ss        (primary)
 *     → templates/SideBar.ss                 (fallback)
 *
 *   <% include MyNS/SideBar %>
 *     → templates/MyNS/Includes/SideBar.ss   (primary)
 *     → templates/MyNS/SideBar.ss            (fallback)
 *
 * The rule emits nothing when no workspace `templates/` directory is found,
 * to avoid false positives in single-file mode or brand-new projects.
 */

import * as path from 'path';
import * as fs from 'fs';
import {
  Diagnostic,
  DiagnosticSeverity,
} from 'vscode-languageserver/node';
import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { isIgnored, emptyIgnoreMap, type IgnoreMap } from './ignoreDirectives';
import { maskCommentsPreservingOffsets } from './commentMasking';
import { lineAtOffset } from '../../../util/offset';
import type { DiagnosticRule } from './types';

export const CODE_UNRESOLVED_INCLUDE = 'SS_W002';

/** Directories to skip when scanning for `templates/` directories. */
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'vendor',
  'cache',
  '.cache',
  'public',
  'dist',
]);

const INCLUDE_TAG_RE = /<%\s*include\s+([\w\\/]+)/g;

export interface UnresolvedIncludeIssue {
  templateName: string;
  line: number;
  charOffset: number;
}

export function buildIncludeCandidatePaths(templateName: string): string[] {
  const normalised = templateName.replace(/\\/g, '/');
  const parts = normalised.split('/');
  const baseName = parts[parts.length - 1];
  const nsPrefix = parts.length > 1 ? parts.slice(0, -1).join('/') + '/' : '';

  return [
    path.join(...(nsPrefix ? [nsPrefix] : []), 'Includes', `${baseName}.ss`),
    path.join(...(nsPrefix ? [nsPrefix] : []), `${baseName}.ss`),
  ];
}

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

export function detectUnresolvedIncludes(
  source: string,
  templateDirs: string[],
  checkExists: (absPath: string) => boolean,
  ignoreMap: IgnoreMap
): UnresolvedIncludeIssue[] {
  if (templateDirs.length === 0) {
    return [];
  }
  const scanSource = maskCommentsPreservingOffsets(source);

  const issues: UnresolvedIncludeIssue[] = [];
  INCLUDE_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INCLUDE_TAG_RE.exec(scanSource)) !== null) {
    const templateName = match[1];
    const nameOffset = match.index + match[0].length - templateName.length;
    const line = lineAtOffset(source, nameOffset);
    if (isIgnored(line, ignoreMap)) {
      continue;
    }
    if (!canResolveInclude(templateName, templateDirs, checkExists)) {
      issues.push({ templateName, line, charOffset: nameOffset });
    }
  }

  return issues;
}

export function findTemplateDirsSync(rootDir: string, maxDepth = 3): string[] {
  const results: string[] = [];

  function scan(dir: string, depth: number): void {
    if (depth > maxDepth) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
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

export const unresolvedIncludeRule: DiagnosticRule = {
  code: CODE_UNRESOLVED_INCLUDE,
  collect({ source, document, ignoreMap, out, workspace }) {
    const map = ignoreMap ?? emptyIgnoreMap();
    const issues = detectUnresolvedIncludes(
      source,
      workspace.templateDirs,
      workspace.fileExists,
      map
    );

    for (const issue of issues) {
      const start = document.positionAt(issue.charOffset);
      const end = document.positionAt(issue.charOffset + issue.templateName.length);
      const diag: Diagnostic = {
        range: { start, end },
        message: `Include template "${issue.templateName}" could not be resolved to an existing .ss file.`,
        severity: DiagnosticSeverity.Warning,
        code: CODE_UNRESOLVED_INCLUDE,
        source: DIAGNOSTIC_SOURCE,
      };
      out.push(diag);
    }
  },
};
