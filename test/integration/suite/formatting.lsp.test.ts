/**
 * formatting.lsp.test.ts
 *
 * Spawn the language server, send a `textDocument/formatting` request for a
 * `<script>`-containing template, and assert that the resulting TextEdit
 * preserves nested JavaScript indentation.
 */

import * as assert from 'assert';
import {
  startServer,
  openDocument,
  DocumentFormattingRequest,
  type LspHandle,
} from './lspClient';
import type { TextEdit } from 'vscode-languageserver-protocol/node';

const URI = 'file:///test/format.ss';

describe('LSP integration: formatting', function () {
  this.timeout(20_000);

  let handle: LspHandle;

  before(async () => {
    handle = await startServer();
  });

  after(async () => {
    await handle.shutdown();
  });

  it('preserves nested JS indent inside <script>', async () => {
    const src = [
      '<script>',
      'function foo() {',
      'if (x) {',
      'bar();',
      '}',
      '}',
      '</script>',
      '',
    ].join('\n');
    await openDocument(handle, URI, src);

    const result = (await handle.connection.sendRequest(DocumentFormattingRequest.type, {
      textDocument: { uri: URI },
      options: { tabSize: 4, insertSpaces: true },
    })) as TextEdit[] | null;

    assert.ok(result && result.length === 1, 'expected one TextEdit');
    const formatted = result[0].newText;
    const lines = formatted.split('\n');
    const barLine = lines.find((l) => l.includes('bar();'));
    assert.ok(barLine, 'expected formatted output to contain "bar();"');
    // Two levels of code, each four spaces.
    const indent = (barLine!.match(/^ */) ?? [''])[0].length;
    assert.ok(
      indent >= 8,
      `expected "bar();" to keep deep JS indent (≥ 8 spaces); got ${indent} (line: ${JSON.stringify(barLine)})\nfull output:\n${formatted}`
    );
  });
});
