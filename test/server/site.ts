/**
 * site.ts — the fixture site, indexed, for tests that need real classes.
 */

import * as path from 'path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { Project } from '../../src/server/features/indexer/project';
import type { IndexerSettings } from '../../src/server/settings';

export const SITE = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'site');
export const INDEX: IndexerSettings = {
  enabled: true,
  includeVendor: false,
  exclude: [],
  includeFolders: [],
  locale: 'en',
};

export async function indexSite(): Promise<Project> {
  const project = new Project();
  await project.configure([SITE], INDEX);
  return project;
}

export function open(file: string, source: string, languageId = 'silverstripe') {
  const filePath = path.join(SITE, file);
  return { filePath, document: TextDocument.create(URI.file(filePath).toString(), languageId, 1, source) };
}

/** `path:line` relative to the site, for comparing locations. */
export function at({ uri, range }: { uri: string; range: { start: { line: number } } }): string {
  return `${path.relative(SITE, URI.parse(uri).fsPath).split(path.sep).join('/')}:${range.start.line + 1}`;
}
