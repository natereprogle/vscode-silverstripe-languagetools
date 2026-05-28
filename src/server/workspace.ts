/**
 * workspace.ts
 *
 * Maintains workspace-folder state for the server.  Workspace folders are
 * supplied on initialize and then mutated by
 * `workspace/didChangeWorkspaceFolders` notifications when the client
 * supports them.
 *
 * Also exposes a small `findTemplateDirs` helper backed by a 30 s cache so
 * the unresolved-include rule doesn't repeatedly walk the same directory
 * tree.
 */

import { URI } from 'vscode-uri';
import { findTemplateDirsSync } from './features/diagnostics/rules/unresolvedIncludeRule';

export interface WorkspaceState {
  /** Absolute file-system paths of every workspace folder. */
  folders: string[];
}

const state: WorkspaceState = {
  folders: [],
};

export function setWorkspaceFolders(uris: string[]): void {
  state.folders = uris.map((u) => uriToFsPath(u)).filter((p): p is string => !!p);
}

export function addWorkspaceFolder(uri: string): void {
  const fsPath = uriToFsPath(uri);
  if (fsPath && !state.folders.includes(fsPath)) {
    state.folders.push(fsPath);
  }
}

export function removeWorkspaceFolder(uri: string): void {
  const fsPath = uriToFsPath(uri);
  if (!fsPath) {
    return;
  }
  state.folders = state.folders.filter((f) => f !== fsPath);
}

export function getWorkspaceFolders(): string[] {
  return state.folders.slice();
}

// ─── templates/ cache ────────────────────────────────────────────────────────

const CACHE_TTL_MS = 30_000;
const templateDirCache = new Map<string, { dirs: string[]; ts: number }>();

export function getTemplateDirsForWorkspaces(): string[] {
  const now = Date.now();
  const result: string[] = [];
  for (const folder of state.folders) {
    const cached = templateDirCache.get(folder);
    if (cached && now - cached.ts < CACHE_TTL_MS) {
      result.push(...cached.dirs);
      continue;
    }
    const dirs = findTemplateDirsSync(folder);
    templateDirCache.set(folder, { dirs, ts: now });
    result.push(...dirs);
  }
  return result;
}

/** Invalidate the templates cache (e.g. after a workspace folder change). */
export function invalidateTemplateDirCache(): void {
  templateDirCache.clear();
}

export function uriToFsPath(uri: string): string | null {
  try {
    return URI.parse(uri).fsPath;
  } catch {
    return null;
  }
}

export function fsPathToUri(fsPath: string): string {
  return URI.file(fsPath).toString();
}
