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
      settings: { html: true, silverstripe: true },
    })) as AutoCloseTagResult | null;
    assert.ok(result, 'expected an auto-close result');
    assert.strictEqual(result!.kind, 'silverstripe');
    assert.ok(result!.snippet.includes('end_if'));
  });

  it('returns end_uncached for `<% uncached %>` opener (BUG A surface)', async () => {
    const src = '<% uncached %>';
    await openDocument(handle, URI, src);
    const result = (await handle.connection.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri: URI },
      position: { line: 0, character: src.length },
      settings: { html: true, silverstripe: true },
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
      settings: { html: true, silverstripe: true },
    })) as AutoCloseTagResult | null;
    assert.strictEqual(result, null);
  });

  it('returns null for a void element', async () => {
    const src = '<br>';
    await openDocument(handle, URI, src);
    const result = (await handle.connection.sendRequest(AutoCloseTagRequest, {
      textDocument: { uri: URI },
      position: { line: 0, character: src.length },
      settings: { html: true, silverstripe: true },
    })) as AutoCloseTagResult | null;
    assert.strictEqual(result, null);
  });
});
