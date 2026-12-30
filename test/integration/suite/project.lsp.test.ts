/**
 * project.lsp.test.ts
 *
 * Opens a copy of the fixture site and checks, over the wire, that indexing
 * starts on its own and follows files as they are created, edited and deleted.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  CodeLensRequest,
  DefinitionRequest,
  DidChangeWatchedFilesNotification,
  DocumentSymbolRequest,
  FileChangeType,
  InlayHintRequest,
  ReferencesRequest,
  SignatureHelpRequest,
  WorkspaceSymbolRequest,
  type CompletionList,
} from 'vscode-languageserver-protocol/node';
import { URI } from 'vscode-uri';

import {
  ExtractIncludeRequest,
  ExtractOptionsRequest,
  ReindexRequest,
  RelatedFilesRequest,
  TemplateMapRequest,
} from '../../../src/shared/protocol';
import { CompletionRequest, openDocument, startServer, type LspHandle } from './lspClient';

const FIXTURE = path.join(__dirname, '..', '..', '..', '..', 'test', 'fixtures', 'site');

describe('LSP integration: project index', function () {
  this.timeout(20_000);

  let site: string;
  let handle: LspHandle;

  before(async () => {
    site = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-site-')));
    fs.cpSync(FIXTURE, site, { recursive: true });
    handle = await startServer(site);
  });

  after(async () => {
    await handle.shutdown();
    fs.rmSync(site, { recursive: true, force: true });
  });

  const uriOf = (file: string): string => URI.file(path.join(site, file)).toString();

  const notify = (file: string, type: FileChangeType): Promise<void> =>
    handle.connection.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: uriOf(file), type }],
    });

  /** Member names offered after `$` in a page template. */
  async function pageMembers(): Promise<string[]> {
    const uri = uriOf('app/templates/Layout/Page.ss');
    await openDocument(handle, uri, '$');
    const list = (await handle.connection.sendRequest(CompletionRequest.type, {
      textDocument: { uri },
      position: { line: 0, character: 1 },
    })) as CompletionList;
    return list.items.map((i) => i.label);
  }

  async function waitFor(what: string, check: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000;
    while (!check()) {
      assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it('indexes on startup without a setting or command', async () => {
    const members = await pageMembers();
    assert.ok(members.includes('Author'), JSON.stringify(members));
    assert.ok(members.includes('Created'), 'inherited from the framework');
  });

  it('shows method parameters', async () => {
    const uri = uriOf('app/templates/Page.ss');
    await openDocument(handle, uri, '$Resized(10, ');
    const help = await handle.connection.sendRequest(SignatureHelpRequest.type, {
      textDocument: { uri },
      position: { line: 0, character: 13 },
    });
    assert.strictEqual(help?.signatures[0]?.label, 'Resized(int $width, $height = 100)');
    assert.strictEqual(help?.activeParameter, 1);
  });

  it('picks up an edited class', async () => {
    const file = 'app/src/Page.php';
    const source = fs.readFileSync(path.join(site, file), 'utf8');
    const end = source.lastIndexOf('}');
    fs.writeFileSync(
      path.join(site, file),
      `${source.slice(0, end)}    public function BrandNew() { return 'x'; }\n}\n`
    );
    await notify(file, FileChangeType.Changed);
    assert.ok((await pageMembers()).includes('BrandNew'));
  });

  it('re-checks open templates when an include appears and disappears', async () => {
    const uri = uriOf('app/templates/Open.ss');
    const include = 'app/templates/Includes/Later.ss';
    const codes = (): unknown[] => (handle.diagnostics.get(uri) ?? []).map((d) => d.code);

    await openDocument(handle, uri, '<% include Later %>');
    await waitFor('the missing include warning', () => codes().length === 1);

    fs.writeFileSync(path.join(site, include), '<p>hi</p>');
    await notify(include, FileChangeType.Created);
    await waitFor('the warning to clear', () => codes().length === 0);

    fs.rmSync(path.join(site, include));
    await notify(include, FileChangeType.Deleted);
    await waitFor('the warning to return', () => codes().length === 1);
  });

  it('answers hints, links, references, symbols, the map and extraction', async () => {
    const { connection } = handle;
    const uri = uriOf('app/templates/Page.ss');
    const source = '<% loop $Related %><b>$Title</b><% end_loop %><% include PersonBox %>';
    await openDocument(handle, uri, source);
    const textDocument = { uri };
    const all = { start: { line: 0, character: 0 }, end: { line: 0, character: source.length } };

    const hints = await connection.sendRequest(InlayHintRequest.type, { textDocument, range: all });
    assert.strictEqual(hints?.length, 1);
    const [lens] = (await connection.sendRequest(CodeLensRequest.type, { textDocument }))!;
    assert.strictEqual(lens.command?.title, 'Rendered by PageController, Page');
    const references = await connection.sendRequest(ReferencesRequest.type, {
      textDocument,
      position: { line: 0, character: 10 },
      context: { includeDeclaration: false },
    });
    assert.deepStrictEqual(references?.map((r) => r.uri), [uri]);
    const outline = await connection.sendRequest(DocumentSymbolRequest.type, { textDocument });
    assert.deepStrictEqual(outline?.map((s) => s.name), ['loop $Related', 'include PersonBox']);
    const found = await connection.sendRequest(WorkspaceSymbolRequest.type, { query: 'personbox' });
    assert.strictEqual(found?.length, 1);
    const map = await connection.sendRequest(TemplateMapRequest);
    assert.ok(map.templates.some((t) => t.name === 'PersonBox'));

    const options = await connection.sendRequest(ExtractOptionsRequest, { textDocument });
    assert.strictEqual(options?.ask, false);
    const result = await connection.sendRequest(ExtractIncludeRequest, {
      textDocument,
      range: { start: { line: 0, character: 19 }, end: { line: 0, character: 32 } },
      name: 'Bold',
      directory: options!.directories[0].path,
    });
    assert.ok(result && 'edit' in result, JSON.stringify(result));
    assert.strictEqual(result.uri, uriOf('app/templates/Includes/Bold.ss'));
  });

  it('answers for template names in PHP, and re-checks them', async () => {
    const { connection } = handle;
    const uri = uriOf('app/src/Fresh.php');
    const line = "  function a() { return $this->renderWith('App/Fresh'); }";
    await openDocument(handle, uri, `<?php\nclass Fresh {\n${line}\n}`, 'php');
    const codes = (): unknown[] => (handle.diagnostics.get(uri) ?? []).map((d) => d.code);
    await waitFor('the missing template warning', () => codes().includes('SS_W007'));

    const textDocument = { uri };
    const position = { line: 2, character: line.indexOf('Fresh') + 1 };
    const list = (await connection.sendRequest(CompletionRequest.type, { textDocument, position })) as CompletionList;
    assert.ok(list.items.some((i) => i.label === 'App/ProfileCard'));

    fs.writeFileSync(path.join(site, 'app/templates/App/Fresh.ss'), 'hi');
    await notify('app/templates/App/Fresh.ss', FileChangeType.Created);
    await waitFor('the warning to clear', () => codes().length === 0);
    const created = uriOf('app/templates/App/Fresh.ss');
    const found = await connection.sendRequest(DefinitionRequest.type, { textDocument, position });
    assert.deepStrictEqual((found as { uri: string }[]).map((l) => l.uri), [created]);
    const related = await connection.sendRequest(RelatedFilesRequest, { textDocument, position });
    assert.deepStrictEqual(related?.map((f) => f.uri), [created]);
  });

  it('follows language files', async () => {
    const uri = uriOf('app/templates/Translated.ss');
    const codes = (): unknown[] => (handle.diagnostics.get(uri) ?? []).map((d) => d.code);
    await openDocument(handle, uri, '<%t Page.LATER %>');
    await waitFor('the missing key warning', () => codes().includes('SS_W005'));
    fs.writeFileSync(path.join(site, 'app/lang/en_NZ.yml'), 'en_NZ:\n  Page:\n    LATER: Later\n');
    await notify('app/lang/en_NZ.yml', FileChangeType.Created);
    await waitFor('the warning to clear', () => codes().length === 0);
  });

  it('reports counts from the re-index command', async () => {
    const result = await handle.connection.sendRequest(ReindexRequest);
    assert.ok(result.classCount > 0 && result.templateCount > 0, JSON.stringify(result));
  });
});

describe('LSP integration: ssconfig.json', function () {
  this.timeout(20_000);

  it('takes precedence over the editor settings, and is followed as it changes', async () => {
    const site = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-levels-')));
    const config = path.join(site, 'ssconfig.json');
    const uri = URI.file(path.join(site, 'Page.ss')).toString();
    const handle = await startServer(site, {
      diagnostics: { backslashes: 'information', htmlComments: 'warning' },
    });
    const expectLevels = async (expected: object): Promise<void> => {
      const read = (): object =>
        Object.fromEntries((handle.diagnostics.get(uri) ?? []).map((d) => [d.code, d.severity]));
      for (let i = 0; i < 100 && JSON.stringify(read()) !== JSON.stringify(expected); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.deepStrictEqual(read(), expected);
    };
    const changed = (type: FileChangeType): Promise<void> =>
      handle.connection.sendNotification(DidChangeWatchedFilesNotification.type, {
        changes: [{ uri: URI.file(config).toString(), type }],
      });

    try {
      await openDocument(handle, uri, '<script>/\\d/</script>\n<!-- a -->');
      await expectLevels({ SS_W003: 3, SS_H001: 2 });

      fs.writeFileSync(config, '{"diagnostics": {"backslashes": "error"}}');
      await changed(FileChangeType.Created);
      await expectLevels({ SS_W003: 1, SS_H001: 2 });

      fs.writeFileSync(config, '{"diagnostics": {"backslashes": "off"}}');
      await changed(FileChangeType.Changed);
      await expectLevels({ SS_H001: 2 });

      fs.rmSync(config);
      await changed(FileChangeType.Deleted);
      await expectLevels({ SS_W003: 3, SS_H001: 2 });
    } finally {
      await handle.shutdown();
      fs.rmSync(site, { recursive: true, force: true });
    }
  });
});
