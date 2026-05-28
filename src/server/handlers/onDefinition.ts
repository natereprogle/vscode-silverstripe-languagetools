/**
 * onDefinition.ts — `textDocument/definition` handler.
 */

import type {
  DefinitionParams,
  Location,
} from 'vscode-languageserver/node';

import { documents } from '../documents';
import { logDebug, logError } from '../logger';
import { getIndexService } from '../features/indexer/indexService';
import { resolveDefinition } from '../features/definition/resolver';
import { getWorkspaceFolders, getTemplateDirsForWorkspaces } from '../workspace';

export async function handleDefinition(
  params: DefinitionParams
): Promise<Location | Location[] | null> {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return null;
  }
  try {
    const index = getIndexService().getIndex();
    if (!index) {
      logDebug('Definition request: index not available.', { uri: document.uri });
      return null;
    }

    const offset = document.offsetAt(params.position);
    const result = await resolveDefinition({
      document,
      offset,
      index,
      workspaceFolderPaths: getWorkspaceFolders(),
      templateDirs: getTemplateDirsForWorkspaces(),
    });

    switch (result.kind) {
      case 'none':
      case 'no-index':
        return null;
      case 'locations':
        return result.locations.length === 1
          ? result.locations[0]
          : result.locations;
    }
  } catch (error) {
    logError('Definition handler failed.', error, { uri: document.uri });
    return null;
  }
}
