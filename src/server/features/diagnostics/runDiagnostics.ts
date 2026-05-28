/**
 * runDiagnostics.ts
 *
 * The diagnostic pipeline that runs on every document change.
 *
 *   1. The `documents.onDidChangeContent` listener in `server.ts` calls
 *      {@link runDiagnostics} with the freshly-changed document.
 *   2. We build the `IgnoreMap` once (see
 *      `rules/ignoreDirectives.ts`) and pass it to every rule so they
 *      consistently honour `silverstripe-ignore` directives.
 *   3. We assemble a `workspace` snapshot — template directories and an
 *      `fs.existsSync` callback — that rules like
 *      `unresolvedIncludeRule` need without having to reach into the
 *      filesystem themselves.
 *   4. We iterate {@link DIAGNOSTIC_RULES} in order, catching any
 *      throws so a single buggy rule never breaks the whole pipeline,
 *      and accumulate every produced {@link Diagnostic} into one array.
 *   5. We push the array to the client via
 *      `textDocument/publishDiagnostics`.
 *
 * The {@link clearDiagnostics} helper is used by `onDidClose` to wipe
 * the Problems panel for a file the user closed.
 */

import * as fs from 'fs';

import type { Connection, Diagnostic } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { DIAGNOSTIC_RULES } from './rules';
import { buildIgnoreMapForDocument } from './rules/ignoreDirectives';
import { logDebug, logError } from '../../logger';
import { getTemplateDirsForWorkspaces, uriToFsPath } from '../../workspace';

export async function runDiagnostics(
  connection: Connection,
  document: TextDocument
): Promise<void> {
  const source = document.getText();
  const ignoreMap = buildIgnoreMapForDocument(source, document);
  const diagnostics: Diagnostic[] = [];

  const t0 = Date.now();
  const workspace = {
    templateDirs: getTemplateDirsForWorkspaces(),
    fileExists: (absPath: string) => {
      try {
        return fs.existsSync(absPath);
      } catch {
        return false;
      }
    },
    documentFsPath: uriToFsPath(document.uri),
  };

  for (const rule of DIAGNOSTIC_RULES) {
    try {
      rule.collect({ source, document, ignoreMap, out: diagnostics, workspace });
    } catch (error) {
      logError('Diagnostic rule threw.', error, {
        ruleCode: rule.code,
        uri: document.uri,
      });
    }
  }

  await connection.sendDiagnostics({ uri: document.uri, diagnostics });

  logDebug('Diagnostics computed.', {
    uri: document.uri,
    ruleCount: DIAGNOSTIC_RULES.length,
    diagnosticCount: diagnostics.length,
    durationMs: Date.now() - t0,
  });
}

export function clearDiagnostics(
  connection: Connection,
  documentUri: string
): void {
  void connection.sendDiagnostics({ uri: documentUri, diagnostics: [] });
}
