/**
 * server.ts
 *
 * Language-server entry point, started by `src/client/lspClient.ts`.  Declares
 * capabilities and connects each LSP message to its feature.  Feature logic
 * lives in `features/`; shared state lives in `context.ts`.
 */

import {
  CodeActionKind,
  CodeLensRequest,
  CompletionRequest,
  DefinitionRequest,
  DidChangeTextDocumentNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  FileChangeType,
  ReferencesRequest,
  TextDocumentSyncKind,
  type InitializeParams,
  type InitializeResult,
} from 'vscode-languageserver/node';

import {
  AutoCloseTagRequest,
  EmbeddedScriptRequest,
  ExtractIncludeRequest,
  ExtractOptionsRequest,
  ReindexRequest,
  RelatedFilesRequest,
  TemplateMapRequest,
} from '../shared/protocol';
import {
  connection,
  documents,
  liveTemplates,
  project,
  projectConfig,
  refresh,
  publishAllDiagnostics,
  publishDiagnostics,
  readText,
  settings,
  toFsPath,
  withDocument,
  withTemplate,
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
import { getExtractOptions, runExtractInclude } from './features/refactor/refactorActions';
import { SURROUND_KIND } from './features/refactor/surroundWith';
import { getPhpLenses, getTemplateLenses } from './features/silverstripe/codeLens';
import { provideSilverStripeCompletions } from './features/silverstripe/completion';
import { findDefinitions } from './features/silverstripe/definition';
import { provideSilverStripeHover } from './features/silverstripe/hover';
import { getInlayHints } from './features/silverstripe/inlayHints';
import { completeTemplateName, findRenderedTemplates } from './features/silverstripe/phpTemplates';
import { findRelatedFiles } from './features/silverstripe/relatedFiles';
import { findPhpReferences, findTemplateReferences } from './features/silverstripe/references';
import { provideSignatureHelp } from './features/silverstripe/signatureHelp';
import { getDocumentSymbols, getWorkspaceSymbols } from './features/silverstripe/symbols';
import { getTemplateMap } from './features/silverstripe/templateMap';
import { isProjectConfig } from './projectConfig';
import { logError, setLoggerConnection } from './logger';

// First, so that everything below logs to the editor.
setLoggerConnection(connection);

/* ── lifecycle ───────────────────────────────────────────────────────────── */

/** Paths of the workspace folders. */
let folders: string[] = [];

/**
 * Tells the project what to index, which starts indexing if that is new.
 *
 * @returns {Promise<void>} When indexing is done.  A failure is logged.
 */
async function configureProject(): Promise<void> {
  try {
    await project.configure(folders, (await settings.getSettings()).index);
  } catch (error) {
    logError('Could not index the project.', error);
  }
}

/**
 * PHP files only get what concerns templates.  Registering them
 * apart keeps every other feature to templates.  Their text is needed too, or
 * the links would sit on the wrong lines while a class is being edited.
 *
 * @returns {Promise<void>} When the editor has accepted everything.  A failure is logged.
 */
async function registerPhp(): Promise<void> {
  const options = { documentSelector: [{ scheme: 'file', language: 'php' }] };
  try {
    await Promise.all([
      connection.client.register(DidOpenTextDocumentNotification.type, options),
      connection.client.register(DidChangeTextDocumentNotification.type, {
        ...options,
        syncKind: TextDocumentSyncKind.Incremental,
      }),
      connection.client.register(DidCloseTextDocumentNotification.type, options),
      connection.client.register(CompletionRequest.type, {
        ...options,
        triggerCharacters: ["'", '"', '/', '\\'],
      }),
      connection.client.register(DefinitionRequest.type, options),
      connection.client.register(CodeLensRequest.type, options),
      connection.client.register(ReferencesRequest.type, options),
    ]);
  } catch (error) {
    logError('Could not add template links to PHP files.', error);
  }
}

// The first message: the editor says what it supports, and gets our capabilities back.
connection.onInitialize((params: InitializeParams): InitializeResult => {
  const { workspace, textDocument } = params.capabilities;
  // Remember what the editor can do. Anything it does not mention, it lacks.
  refresh.codeLens = workspace?.codeLens?.refreshSupport ?? false;
  refresh.inlayHints = workspace?.inlayHint?.refreshSupport ?? false;
  // PHP is only registered when the editor allows it for all of these, not for some.
  const canRegisterPhp =
    textDocument?.synchronization?.dynamicRegistration &&
    textDocument.completion?.dynamicRegistration &&
    textDocument.definition?.dynamicRegistration &&
    textDocument.codeLens?.dynamicRegistration &&
    textDocument.references?.dynamicRegistration;
  settings.hasConfigurationCapability = workspace?.configuration ?? false;
  // `rootUri` is for editors that don't know workspace folders.
  const uris = params.workspaceFolders?.map((f) => f.uri) ?? (params.rootUri ? [params.rootUri] : []);
  folders = uris.map(toFsPath);
  projectConfig.folders = folders;

  // Requests to the editor are only allowed once it has our answer.
  connection.onInitialized(() => {
    if (workspace?.workspaceFolders) {
      // A folder was added to or removed from the workspace.
      connection.workspace.onDidChangeWorkspaceFolders(({ added, removed }) => {
        const gone = removed.map((f) => toFsPath(f.uri));
        folders = [...folders.filter((f) => !gone.includes(f)), ...added.map((f) => toFsPath(f.uri))];
        projectConfig.folders = folders;
        publishAllDiagnostics();
        void configureProject();
      });
    }
    if (canRegisterPhp) {
      void registerPhp();
    }
    // Not awaited: requests wait for `project.ready` themselves.
    void configureProject();
  });

  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      completionProvider: {
        // Characters that open completion. They cover SilverStripe, HTML, CSS and
        // JavaScript.
        triggerCharacters: ['<', '%', '/', ' ', '=', '"', "'", ':', '.', '#', '@', '$', '-', '`'],
      },
      hoverProvider: true,
      signatureHelpProvider: { triggerCharacters: ['(', ','] },
      definitionProvider: true,
      referencesProvider: true,
      documentSymbolProvider: true,
      workspaceSymbolProvider: true,
      inlayHintProvider: true,
      codeLensProvider: {},
      codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix, CodeActionKind.RefactorExtract, SURROUND_KIND] },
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

// A setting changed. Any of them may affect what is on screen, so check everything.
connection.onDidChangeConfiguration(() => {
  settings.invalidate();
  publishAllDiagnostics();
  refresh.all();
  void configureProject();
});

// Files changed on disk, by any program. `lspClient.ts` lists which are watched.
connection.onDidChangeWatchedFiles(({ changes }) => {
  // A changed `ssconfig.json` can change the level of any problem.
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

// Check a document when it is opened and after every edit.
documents.onDidChangeContent(({ document }) => void publishDiagnostics(document));
// Clear the problems of a closed document, or they would stay in the list.
documents.onDidClose(({ document }) => {
  void connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
});

/* ── requests ────────────────────────────────────────────────────────────── */

// Completion: template names in PHP. In a template, our own first, then those of the
// language around the cursor.
connection.onCompletion(
  withDocument('Completion', async (document, { position }) => {
    await project.ready;
    if (document.languageId === 'php') {
      return completeTemplateName(document, position, project);
    }
    const { locale } = (await settings.getSettings()).index;
    const own = provideSilverStripeCompletions(document, position, toFsPath(document.uri), project, locale);
    const mode = getModeAt(document, position);
    // Within a SilverStripe tag no other language applies, so "nothing" is the answer.
    if (own || mode === 'silverstripe' || mode === 'silverstripe-comment') {
      return own;
    }
    return getEmbeddedService(mode).doComplete(buildVirtualDocument(document, mode), position);
  })
);

// Hover, with the same order as completion.
connection.onHover(
  withTemplate('Hover', async (document, { position }) => {
    await project.ready;
    const { locale } = (await settings.getSettings()).index;
    const own = provideSilverStripeHover(document, position, toFsPath(document.uri), project, locale);
    const mode = getModeAt(document, position);
    // Within a SilverStripe tag no other language applies, so "nothing" is the answer.
    if (own || mode === 'silverstripe' || mode === 'silverstripe-comment') {
      return own;
    }
    return getEmbeddedService(mode).doHover(buildVirtualDocument(document, mode), position);
  })
);

// The parameters of the method whose arguments are being typed.
connection.onSignatureHelp(
  withTemplate('Signature help', async (document, { position }) => {
    await project.ready;
    return provideSignatureHelp(document.getText(), document.offsetAt(position), toFsPath(document.uri), project);
  })
);

// Go to Definition: from a template name in PHP, or from anything in a template.
connection.onDefinition(
  withDocument('Definition', async (document, { position }) => {
    await project.ready;
    if (document.languageId === 'php') {
      return findRenderedTemplates(document.getText(), document.offsetAt(position), project);
    }
    const { locale } = (await settings.getSettings()).index;
    return findDefinitions(document.getText(), document.offsetAt(position), toFsPath(document.uri), project, locale);
  })
);

// Find All References. Unsaved templates are searched as they are in the editor.
connection.onReferences(
  withDocument('References', async (document, { position }) => {
    await project.ready;
    const filePath = toFsPath(document.uri);
    const offset = document.offsetAt(position);
    return document.languageId === 'php'
      ? findPhpReferences(document, offset, filePath, project, liveTemplates())
      : findTemplateReferences(document.getText(), offset, filePath, project, liveTemplates());
  })
);

// The links above PHP classes and members, and at the top of templates.
connection.onCodeLens(
  withDocument('Code lens', async (document) => {
    await project.ready;
    const { codeLens } = await settings.getSettings(document.uri);
    const filePath = toFsPath(document.uri);
    if (document.languageId === 'php') {
      // Without an index, every class would seem unused.
      return codeLens.php && project.knowsPhp ? getPhpLenses(document, filePath, project) : [];
    }
    return codeLens.templates ? getTemplateLenses(document, filePath, project) : [];
  })
);

// Types shown within the text, for the part that is on screen.
connection.languages.inlayHint.on(
  withTemplate('Inlay hints', async (document, { range }) => {
    await project.ready;
    const { inlayHints } = await settings.getSettings(document.uri);
    return getInlayHints(document, range, toFsPath(document.uri), project, inlayHints);
  })
);

// The Outline view and breadcrumbs.
connection.onDocumentSymbol(withTemplate('Outline', getDocumentSymbols));

// Go to Symbol in Workspace, which finds templates by name.
connection.onWorkspaceSymbol(async ({ query }) => {
  await project.ready;
  return getWorkspaceSymbols(query, project.templates);
});

// The lightbulb: quick fixes and refactorings.
connection.onCodeAction(
  withTemplate('Code action', async (document, params) => {
    const { extractInclude } = await settings.getSettings(document.uri);
    return buildCodeActions(params, document, { project, extractInclude });
  })
);

// What can be collapsed.
connection.onFoldingRanges(withTemplate('Folding', getFoldingRanges));

// Editing an opening tag along with its closing tag.
connection.languages.onLinkedEditingRange(
  withTemplate('Linked tags', async (document, { position }) =>
    (await settings.getSettings(document.uri)).autoRename.htmlTags ? getLinkedTags(document, position) : null
  )
);

// Format Document. `options` holds the editor's own indentation, used when our settings
// leave it open.
connection.onDocumentFormatting(
  withTemplate('Format', async (document, { options }) =>
    formatDocument(document, (await settings.getSettings(document.uri)).format, options)
  )
);

// Format Selection.
connection.onDocumentRangeFormatting(
  withTemplate('Format selection', async (document, { options, range }) =>
    formatRange(document, range, (await settings.getSettings(document.uri)).format, options)
  )
);

connection.onRequest(
  // The user typed `>`: which closing tag belongs there, if any?
  AutoCloseTagRequest,
  withTemplate('Auto-close', async (document, params) => {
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
  // May VS Code's JavaScript support answer here? Null means no.
  EmbeddedScriptRequest,
  withTemplate('Embedded script', async (document, { position, feature }) => {
    // Outside of a script there is nothing for it to answer.
    if (getModeAt(document, position) !== 'javascript') {
      return null;
    }
    await project.ready;
    const filePath = toFsPath(document.uri);
    // See whether SilverStripe has an answer, for only the feature that was asked for.
    const own = {
      /**
       * Checks for our own completions.
       *
       * @returns {number | undefined} Their number, where 0 counts as no answer.
       */
      completion: () =>
        provideSilverStripeCompletions(document, position, filePath, project)?.items.length,
      /**
       * Checks for our own hover.
       *
       * @returns {Hover | null} The hover, or null.
       */
      hover: () => provideSilverStripeHover(document, position, filePath, project),
      /**
       * Checks for our own signature help.
       *
       * @returns {SignatureHelp | null} The signature help, or null.
       */
      signature: () =>
        provideSignatureHelp(document.getText(), document.offsetAt(position), filePath, project),
    }[feature]();
    return own ? null : buildVirtualDocument(document, 'javascript').getText();
  })
);

connection.onRequest(
  // Which folders can a new include go in?
  ExtractOptionsRequest,
  withTemplate('Extract options', async (document) => {
    await project.ready;
    const { extractInclude } = await settings.getSettings(document.uri);
    return getExtractOptions(toFsPath(document.uri), project, extractInclude);
  })
);

connection.onRequest(
  // The edit that moves the selection into a new include.
  ExtractIncludeRequest,
  withTemplate('Extract to include', async (document, params) => {
    await project.ready;
    const { extractInclude } = await settings.getSettings(document.uri);
    return runExtractInclude(document, toFsPath(document.uri), params, project, extractInclude);
  })
);

connection.onRequest(
  // Go to Template or PHP Class.
  RelatedFilesRequest,
  withDocument('Related files', async (document, { position }) => {
    await project.ready;
    return findRelatedFiles(document, position, toFsPath(document.uri), project, readText);
  })
);

// The contents of the Template Map.
connection.onRequest(TemplateMapRequest, async () => {
  await project.ready;
  return getTemplateMap(project);
});

// The Reindex Project command.
connection.onRequest(ReindexRequest, async () => {
  // The command may have just turned indexing on.
  settings.invalidate();
  await configureProject();
  return project.rebuild();
});

// Start only now, when every handler above is in place.
documents.listen(connection);
connection.listen();
