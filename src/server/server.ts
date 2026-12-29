/**
 * server.ts
 *
 * Language-server entry point, started by `src/client/lspClient.ts`.  Declares
 * capabilities and connects each LSP message to its feature.  Feature logic
 * lives in `features/`; shared state lives in `context.ts`.
 */

import {
  FileChangeType,
  TextDocumentSyncKind,
  type InitializeParams,
  type InitializeResult,
} from 'vscode-languageserver/node';

import { AutoCloseTagRequest, EmbeddedScriptRequest, ReindexRequest } from '../shared/protocol';
import {
  connection,
  documents,
  project,
  projectConfig,
  publishAllDiagnostics,
  publishDiagnostics,
  settings,
  toFsPath,
  withDocument,
} from './context';
import { getAutoCloseInsertion } from './features/autoClose/decideAutoClose';
import { buildCodeActions } from './features/diagnostics/codeActions';
import { getLinkedTags } from './features/embedded/linkedTags';
import {
  buildVirtualDocument,
  getEmbeddedService,
  getModeAt,
} from './features/embedded/modeService';
import { getFoldingRanges } from './features/folding/folding';
import { formatDocument, formatRange } from './features/formatter/edits';
import { provideSilverStripeCompletions } from './features/silverstripe/completion';
import { findDefinitions } from './features/silverstripe/definition';
import { provideSilverStripeHover } from './features/silverstripe/hover';
import { provideSignatureHelp } from './features/silverstripe/signatureHelp';
import { isProjectConfig } from './projectConfig';
import { logError, setLoggerConnection } from './logger';

setLoggerConnection(connection);

/* ── lifecycle ───────────────────────────────────────────────────────────── */

let folders: string[] = [];

async function configureProject(): Promise<void> {
  try {
    await project.configure(folders, (await settings.getSettings()).index);
  } catch (error) {
    logError('Could not index the project.', error);
  }
}

connection.onInitialize((params: InitializeParams): InitializeResult => {
  const { workspace } = params.capabilities;
  settings.hasConfigurationCapability = workspace?.configuration ?? false;
  const uris = params.workspaceFolders?.map((f) => f.uri) ?? (params.rootUri ? [params.rootUri] : []);
  folders = uris.map(toFsPath);
  projectConfig.folders = folders;

  connection.onInitialized(() => {
    if (workspace?.workspaceFolders) {
      connection.workspace.onDidChangeWorkspaceFolders(({ added, removed }) => {
        const gone = removed.map((f) => toFsPath(f.uri));
        folders = [...folders.filter((f) => !gone.includes(f)), ...added.map((f) => toFsPath(f.uri))];
        projectConfig.folders = folders;
        publishAllDiagnostics();
        void configureProject();
      });
    }
    void configureProject();
  });

  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      completionProvider: {
        triggerCharacters: ['<', '%', '/', ' ', '=', '"', "'", ':', '.', '#', '@', '$', '-', '`'],
      },
      hoverProvider: true,
      signatureHelpProvider: { triggerCharacters: ['(', ','] },
      definitionProvider: true,
      codeActionProvider: true,
      foldingRangeProvider: true,
      linkedEditingRangeProvider: true,
      documentFormattingProvider: true,
      documentRangeFormattingProvider: true,
      workspace: {
        workspaceFolders: { supported: true, changeNotifications: true },
      },
    },
  };
});

connection.onDidChangeConfiguration(() => {
  settings.invalidate();
  publishAllDiagnostics();
  void configureProject();
});

connection.onDidChangeWatchedFiles(({ changes }) => {
  if (changes.some((c) => isProjectConfig(toFsPath(c.uri)))) {
    projectConfig.invalidate();
    publishAllDiagnostics();
  }
  project
    .filesChanged(
      changes.map((c) => ({ filePath: toFsPath(c.uri), deleted: c.type === FileChangeType.Deleted }))
    )
    .catch((error) => logError('Could not apply file changes.', error));
});

/* ── documents ───────────────────────────────────────────────────────────── */

documents.onDidChangeContent(({ document }) => void publishDiagnostics(document));
documents.onDidClose(({ document }) => {
  void connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
});

/* ── requests ────────────────────────────────────────────────────────────── */

connection.onCompletion(
  withDocument('Completion', async (document, { position }) => {
    await project.ready;
    const own = provideSilverStripeCompletions(document, position, toFsPath(document.uri), project);
    const mode = getModeAt(document, position);
    if (own || mode === 'silverstripe' || mode === 'silverstripe-comment') {
      return own;
    }
    return getEmbeddedService(mode).doComplete(buildVirtualDocument(document, mode), position);
  })
);

connection.onHover(
  withDocument('Hover', async (document, { position }) => {
    await project.ready;
    const own = provideSilverStripeHover(document, position, toFsPath(document.uri), project);
    const mode = getModeAt(document, position);
    if (own || mode === 'silverstripe' || mode === 'silverstripe-comment') {
      return own;
    }
    return getEmbeddedService(mode).doHover(buildVirtualDocument(document, mode), position);
  })
);

connection.onSignatureHelp(
  withDocument('Signature help', async (document, { position }) => {
    await project.ready;
    return provideSignatureHelp(document.getText(), document.offsetAt(position), toFsPath(document.uri), project);
  })
);

connection.onDefinition(
  withDocument('Definition', async (document, { position }) => {
    await project.ready;
    return findDefinitions(document.getText(), document.offsetAt(position), toFsPath(document.uri), project);
  })
);

connection.onCodeAction(
  withDocument('Code action', (document, params) => buildCodeActions(params, document))
);

connection.onFoldingRanges(withDocument('Folding', getFoldingRanges));

connection.languages.onLinkedEditingRange(
  withDocument('Linked tags', async (document, { position }) =>
    (await settings.getSettings(document.uri)).autoRename.htmlTags ? getLinkedTags(document, position) : null
  )
);

connection.onDocumentFormatting(
  withDocument('Format', async (document, { options }) =>
    formatDocument(document, (await settings.getSettings(document.uri)).format, options)
  )
);

connection.onDocumentRangeFormatting(
  withDocument('Format selection', async (document, { options, range }) =>
    formatRange(document, range, (await settings.getSettings(document.uri)).format, options)
  )
);

connection.onRequest(
  AutoCloseTagRequest,
  withDocument('Auto-close', async (document, params) => {
    const result = getAutoCloseInsertion(
      document.getText(),
      document.offsetAt(params.position),
      await settings.getAutoClose(document.uri)
    );
    return result
      ? { snippet: result.snippet, insertPosition: result.position, kind: result.kind }
      : null;
  })
);

connection.onRequest(
  EmbeddedScriptRequest,
  withDocument('Embedded script', async (document, { position, feature }) => {
    if (getModeAt(document, position) !== 'javascript') {
      return null;
    }
    await project.ready;
    const filePath = toFsPath(document.uri);
    const own = {
      completion: () =>
        provideSilverStripeCompletions(document, position, filePath, project)?.items.length,
      hover: () => provideSilverStripeHover(document, position, filePath, project),
      signature: () =>
        provideSignatureHelp(document.getText(), document.offsetAt(position), filePath, project),
    }[feature]();
    return own ? null : buildVirtualDocument(document, 'javascript').getText();
  })
);

connection.onRequest(ReindexRequest, async () => {
  // The command may have just turned indexing on.
  settings.invalidate();
  await configureProject();
  return project.rebuild();
});

documents.listen(connection);
connection.listen();
