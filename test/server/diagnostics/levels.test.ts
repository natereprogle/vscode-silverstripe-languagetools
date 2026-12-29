/**
 * levels.test.ts — how each diagnostic's level is configured.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { DIAGNOSTIC_RULES } from '../../../src/server/features/diagnostics/rules';
import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import { TemplateIndex } from '../../../src/server/features/indexer/templateIndex';
import type { DiagnosticLevels } from '../../../src/server/settings';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf-8'));

// One problem for each rule.
const templates = new TemplateIndex();
templates.set('/site/templates/Page.ss', '');
const document = TextDocument.create(
  'file:///site/templates/Bad.ss',
  'silverstripe',
  1,
  '<% if Foo %>\n<% include Missing %>\n<script>/\\d/</script>\n<!-- a -->'
);
const severities = (levels?: DiagnosticLevels) =>
  Object.fromEntries(runDiagnostics(document, templates, levels).map((d) => [d.code, d.severity]));

describe('diagnostic levels', () => {
  it('uses the defaults when nothing is configured', () => {
    assert.deepStrictEqual(severities(), { SS_E001: 1, SS_W001: 2, SS_W002: 2, SS_W003: 2, SS_H001: 4 });
  });

  it('can change or turn off every rule', () => {
    for (const rule of DIAGNOSTIC_RULES) {
      assert.strictEqual(severities({ [rule.setting]: 'information' })[rule.code], 3);
      const off = severities({ [rule.setting]: 'off' });
      assert.ok(!(rule.code in off));
      assert.strictEqual(Object.keys(off).length, DIAGNOSTIC_RULES.length - 1);
    }
  });

  it('lists every rule in package.json', () => {
    const expected = Object.fromEntries(DIAGNOSTIC_RULES.map((r) => [r.setting, r.defaultLevel]));
    const defaults = (entries: [string, { default: string }][]) =>
      Object.fromEntries(entries.map(([name, { default: level }]) => [name, level]));
    const prefix = 'silverstripe.diagnostics.';
    const settings = Object.entries<{ default: string }>(
      readJson('package.json').contributes.configuration.properties
    ).filter(([name]) => name.startsWith(prefix));

    assert.deepStrictEqual(defaults(settings.map(([name, s]) => [name.slice(prefix.length), s])), expected);
  });
});
