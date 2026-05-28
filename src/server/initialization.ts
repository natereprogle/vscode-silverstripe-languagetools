/**
 * initialization.ts
 *
 * Owns the LSP lifecycle: capability negotiation, workspace folder
 * tracking, settings service construction, and the initial PHP index
 * build that's kicked off after the client signals `initialized`.
 *
 * Wiring contract (called once from `server.ts`):
 *
 *   1. `onInitialize`  — the client tells us its capabilities and
 *      workspace folders.  We respond with the capabilities the server
 *      supports (textDocumentSync incremental, completion, hover,
 *      definition, codeAction, formatting, rangeFormatting).  We also
 *      construct the {@link IndexService} singleton at this point so
 *      handlers can call `getIndexService()` safely.
 *
 *   2. `onInitialized` — once the handshake is complete:
 *        • subscribe to workspace-folder change notifications when the
 *          client supports them (so the PHP index follows folder
 *          additions/removals);
 *        • subscribe to `workspace/didChangeConfiguration` so we can
 *          invalidate the cached settings and restart the indexer when
 *          its `enabled` flag toggles;
 *        • perform the initial settings fetch and (if indexing is
 *          enabled) start the background PHP scan.
 *
 * The pair of accessor functions ({@link settingsService},
 * {@link hasWorkspaceFolderCapability}) is exported so handlers can
 * reach the singletons without importing the connection directly.
 */

import type {
  Connection,
  InitializeParams,
  InitializeResult,
} from 'vscode-languageserver/node';
import { TextDocumentSyncKind } from 'vscode-languageserver/node';

import { setLoggerConnection, logInfo, logError } from './logger';
import { SettingsService } from './settings';
import {
  setWorkspaceFolders,
  addWorkspaceFolder,
  removeWorkspaceFolder,
  invalidateTemplateDirCache,
} from './workspace';
import { IndexService, setIndexService, getIndexService } from './features/indexer/indexService';

let _settingsService: SettingsService | null = null;
let _hasWorkspaceFolderCapability = false;

export function settingsService(): SettingsService {
  if (!_settingsService) {
    throw new Error('Settings service not initialised yet.');
  }
  return _settingsService;
}

export function hasWorkspaceFolderCapability(): boolean {
  return _hasWorkspaceFolderCapability;
}

export function registerInitialization(connection: Connection): void {
  setLoggerConnection(connection);

  _settingsService = new SettingsService(connection);

  connection.onInitialize((params: InitializeParams): InitializeResult => {
    const caps = params.capabilities;
    _settingsService!.hasConfigurationCapability = !!caps.workspace?.configuration;
    _hasWorkspaceFolderCapability = !!caps.workspace?.workspaceFolders;

    if (params.workspaceFolders) {
      setWorkspaceFolders(params.workspaceFolders.map((f) => f.uri));
    } else if (params.rootUri) {
      setWorkspaceFolders([params.rootUri]);
    }

    const storagePath: string | null =
      (params.initializationOptions?.storagePath as string | undefined) ?? null;

    const indexService = new IndexService(storagePath);
    setIndexService(indexService);

    logInfo('LSP initialize.', {
      hasConfigurationCapability: _settingsService!.hasConfigurationCapability,
      hasWorkspaceFolderCapability: _hasWorkspaceFolderCapability,
      storagePath,
      workspaceFolderCount: params.workspaceFolders?.length ?? 0,
    });

    return {
      capabilities: {
        textDocumentSync: TextDocumentSyncKind.Incremental,
        completionProvider: {
          resolveProvider: false,
          triggerCharacters: [
            '<', '%', '/', ' ', '=', '"', "'", ':', '.', '#', '@', '$', '-', '`',
          ],
        },
        hoverProvider: true,
        definitionProvider: true,
        codeActionProvider: true,
        documentFormattingProvider: true,
        documentRangeFormattingProvider: true,
        workspace: {
          workspaceFolders: {
            supported: _hasWorkspaceFolderCapability,
            changeNotifications: _hasWorkspaceFolderCapability,
          },
        },
      },
    };
  });

  connection.onInitialized(async () => {
    logInfo('LSP initialized.');

    if (_hasWorkspaceFolderCapability) {
      connection.workspace.onDidChangeWorkspaceFolders((event) => {
        for (const removed of event.removed) {
          removeWorkspaceFolder(removed.uri);
        }
        for (const added of event.added) {
          addWorkspaceFolder(added.uri);
        }
        invalidateTemplateDirCache();
        logInfo('Workspace folders changed.', {
          added: event.added.length,
          removed: event.removed.length,
        });
      });
    }

    connection.onDidChangeConfiguration(async () => {
      logInfo('Configuration changed; refreshing cached settings.');
      _settingsService!.invalidate();
      const global = await _settingsService!.getSettings();
      getIndexService().setSettings(global);
      if (global.index.enabled) {
        try {
          await getIndexService().start(false);
        } catch (error) {
          logError('Index restart failed after config change.', error);
        }
      } else {
        getIndexService().invalidate();
      }
    });

    try {
      const global = await _settingsService!.getSettings();
      getIndexService().setSettings(global);
      if (global.index.enabled) {
        await getIndexService().start(false);
      }
    } catch (error) {
      logError('Initial index build failed.', error);
    }
  });
}
