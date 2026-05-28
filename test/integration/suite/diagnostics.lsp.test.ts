/**
 * diagnostics.lsp.test.ts
 *
 * Spawn the compiled language server and assert it publishes the diagnostics
 * we expect for a known-broken `.ss` document, and (most importantly) does
 * NOT report a false positive for `<% uncached %>...<% end_uncached %>`
 * (Bug A regression).
 */

import * as assert from 'assert';
import {
  startServer,
  openDocument,
  type LspHandle,
} from './lspClient';

const URI_UNCLOSED = 'file:///test/unclosed.ss';
const URI_UNCACHED = 'file:///test/uncached.ss';

describe('LSP integration: diagnostics', function () {
  this.timeout(20_000);

  let handle: LspHandle;

  before(async () => {
    handle = await startServer();
  });

  after(async () => {
    await handle.shutdown();
  });

  it('reports SS_E001 for an unclosed if block', async () => {
    await openDocument(handle, URI_UNCLOSED, '<% if $X %>\n<p>hi</p>\n');
    const diags = handle.diagnostics.get(URI_UNCLOSED) ?? [];
    assert.ok(diags.length >= 1, `expected at least one diagnostic, got ${JSON.stringify(diags)}`);
    assert.ok(
      diags.some((d) => d.code === 'SS_E001'),
      `expected SS_E001 in ${JSON.stringify(diags.map((d) => d.code))}`
    );
  });

  it('does NOT report unclosed for `<% uncached %>...<% end_uncached %>` (BUG A regression)', async () => {
    await openDocument(
      handle,
      URI_UNCACHED,
      '<% uncached %>\n<p>fresh</p>\n<% end_uncached %>\n'
    );
    const diags = handle.diagnostics.get(URI_UNCACHED) ?? [];
    assert.deepStrictEqual(
      diags,
      [],
      `expected no diagnostics for balanced uncached block, got ${JSON.stringify(diags)}`
    );
  });
});
