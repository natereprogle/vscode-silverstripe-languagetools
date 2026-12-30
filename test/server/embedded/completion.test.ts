/**
 * completion.test.ts — CSS completion next to directives and variables.
 */

import * as assert from 'assert';
import type { CompletionList } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';

import {
  buildVirtualDocument,
  getEmbeddedService,
  getModeAt,
} from '../../../src/server/features/embedded/modeService';

describe('CSS completion in templates', () => {
  // `|` is where a property name is being typed.
  for (const body of [
    '.a { <% if $B %>col|<% end_if %> }',
    '.a { <% if $B %>x: y;<% else %>x: z;<% end_if %> col| }',
    '.a { width: {$W}px; col| }',
    '.a { background: $Colour.Dark("x"); col| }',
    '<% loop $C %>.c-$ID { col| }<% end_loop %>',
    '.c-{$ID} { col| }',
  ]) {
    it(body, () => {
      const source = `<style>\n${body}\n</style>`;
      const document = TextDocument.create('file:///a.ss', 'silverstripe', 1, source.replace('|', ''));
      const position = document.positionAt(source.indexOf('|'));
      assert.strictEqual(getModeAt(document, position), 'css');
      const virtual = buildVirtualDocument(document, 'css');
      // Positions only match when the lengths do.
      assert.strictEqual(virtual.getText().length, document.getText().length);
      const { items } = getEmbeddedService('css').doComplete(virtual, position) as CompletionList;
      assert.ok(items.some((i) => i.label === 'color'));
    });
  }
});
