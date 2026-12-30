/**
 * site.ts — the fixture site, indexed, for tests that need real classes.
 */

import * as path from 'path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { Project } from '../../src/server/features/indexer/project';
import type { IndexerSettings } from '../../src/server/settings';

// The fixture site, seen from the compiled file in `out-test`.
export const SITE = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'site');
// Index the PHP of the project, and load `vendor/` only as needed.
export const INDEX: IndexerSettings = {
  enabled: true,
  includeVendor: false,
  exclude: [],
  includeFolders: [],
  locale: 'en',
};

/**
 * Indexes the fixture site afresh, so that a test may change the result.
 *
 * @returns {Promise<Project>} The indexed project.
 */
export async function indexSite(): Promise<Project> {
  const project = new Project();
  await project.configure([SITE], INDEX);
  return project;
}

/**
 * A document that seems to be in the site.  Nothing is written to disk.
 *
 * @param {string} file - Path below the site.
 * @param {string} source - Its text.
 * @param {string} languageId - Its language, `silverstripe` or `php`.
 * @returns {{ filePath: string; document: TextDocument; }} The document and its full
 *   path.
 */
export function open(file: string, source: string, languageId = 'silverstripe') {
  const filePath = path.join(SITE, file);
  return { filePath, document: TextDocument.create(URI.file(filePath).toString(), languageId, 1, source) };
}

/**
 * `path:line` relative to the site, for comparing locations.
 *
 * @param {{ uri: string; range: { start: { line: number } } }} location - The location.
 * @returns {string} The path and its line, counted from 1.
 */
export function at({ uri, range }: { uri: string; range: { start: { line: number } } }): string {
  return `${path.relative(SITE, URI.parse(uri).fsPath).split(path.sep).join('/')}:${range.start.line + 1}`;
}
