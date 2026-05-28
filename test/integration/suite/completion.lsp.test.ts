/**
 * completion.lsp.test.ts
 *
 * Confirms that SS-mode completion returns the keyword catalogue and that
 * embedded-CSS completion returns CSS suggestions inside `<style>`.
 */

import * as assert from 'assert';
import {
  startServer,
  openDocument,
  CompletionRequest,
  type LspHandle,
} from './lspClient';
import type { CompletionList, CompletionItem } from 'vscode-languageserver-protocol/node';

const URI = 'file:///test/completion.ss';

describe('LSP integration: completion', function () {
  this.timeout(20_000);

  let handle: LspHandle;

  before(async () => {
    handle = await startServer();
  });

  after(async () => {
    await handle.shutdown();
  });

  it('returns SilverStripe keyword completions inside <% … %>', async () => {
    const src = '<% \n';
    await openDocument(handle, URI, src);
    const result = (await handle.connection.sendRequest(CompletionRequest.type, {
      textDocument: { uri: URI },
      position: { line: 0, character: 3 },
    })) as CompletionList | CompletionItem[] | null;

    assert.ok(result, 'expected a completion result');
    const items = Array.isArray(result) ? result : result.items;
    const labels = items.map((i) => i.label);
    assert.ok(labels.includes('if'), `expected "if" in ${JSON.stringify(labels)}`);
    assert.ok(labels.includes('loop'));
    assert.ok(labels.includes('end_uncached'));
  });

  it('delegates to the embedded CSS service inside <style>', async () => {
    const src = '<style>\n.a { col\n}\n</style>';
    await openDocument(handle, URI, src);
    // line 1 = `.a { col`, position right after "col"
    const result = (await handle.connection.sendRequest(CompletionRequest.type, {
      textDocument: { uri: URI },
      position: { line: 1, character: 8 },
    })) as CompletionList | CompletionItem[] | null;

    assert.ok(result, 'expected a completion result for CSS');
    const items = Array.isArray(result) ? result : result.items;
    const hasColor = items.some((i) => typeof i.label === 'string' && i.label.startsWith('color'));
    assert.ok(hasColor, `expected a "color"-prefixed completion in ${JSON.stringify(items.map((i) => i.label))}`);
  });
});
