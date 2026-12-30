/**
 * autoClose.lsp.test.ts
 *
 * Exercises the custom `silverstripe/autoCloseTag` request.
 */

import * as assert from 'assert';
import { startServer, openDocument, type LspHandle } from './lspClient';
import {
  AutoCloseTagRequest,
  type AutoCloseTagResult,
} from '../../../src/shared/protocol';

// Not on disk; the server only knows what it is sent.
const URI = 'file:///test/autoclose.ss';

describe('LSP integration: autoCloseTag', function () {
  this.timeout(20_000);

  let handle: LspHandle;

  before(async () => {
    handle = await startServer();
  });

  after(async () => {
    await handle.shutdown();
  });

  it('returns end_if for `<% if $A %>` opener', async () => {
    const src = '<% if $A %>';
    await openDocument(handle, URI, src);
    const result = (await handle.connection.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri: URI },
      position: { line: 0, character: src.length },
    })) as AutoCloseTagResult | null;
    assert.ok(result, 'expected an auto-close result');
    assert.strictEqual(result!.kind, 'silverstripe');
    assert.ok(result!.snippet.includes('end_if'));
  });

  it('returns end_uncached for `<% uncached %>` opener', async () => {
    const src = '<% uncached %>';
    await openDocument(handle, URI, src);
    const result = (await handle.connection.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri: URI },
      position: { line: 0, character: src.length },
    })) as AutoCloseTagResult | null;
    assert.ok(result);
    assert.strictEqual(result!.kind, 'silverstripe');
    assert.ok(result!.snippet.includes('end_uncached'));
  });

  it('returns null when there is no opener anywhere before the cursor', async () => {
    const src = 'plain text without tags';
    await openDocument(handle, URI, src);
    const result = (await handle.connection.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri: URI },
      position: { line: 0, character: src.length },
    })) as AutoCloseTagResult | null;
    assert.strictEqual(result, null);
  });

  it('returns null for a void element', async () => {
    const src = '<br>';
    await openDocument(handle, URI, src);
    const result = (await handle.connection.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri: URI },
      position: { line: 0, character: src.length },
    })) as AutoCloseTagResult | null;
    assert.strictEqual(result, null);
  });

  it('leaves PHP alone, whose generics look like tags', async () => {
    const uri = 'file:///test/Generics.php';
    // The parser skips from `<?php` to the first `>`, so there must be one before.
    const src = '<?php\n$a->b();\n/** @return DataList<SomeObject>';
    await openDocument(handle, uri, src, 'php');
    const result = await handle.connection.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri },
      position: { line: 2, character: src.split('\n')[2].length },
    });
    assert.strictEqual(result, null);
  });
});
