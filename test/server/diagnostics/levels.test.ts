/**
 * levels.test.ts — how each diagnostic's level is configured.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

import { DIAGNOSTIC_RULES } from '../../../src/server/features/diagnostics/rules';
import { runDiagnostics } from '../../../src/server/features/diagnostics/runDiagnostics';
import type { Project } from '../../../src/server/features/indexer/project';
import type { DiagnosticLevels } from '../../../src/server/settings';
import { indexSite, open } from '../site';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
/**
 * Reads a JSON file of this repository.
 *
 * @param {string} file - Path below the root.
 * @returns {any} The parsed contents.
 * @throws {Error} If it does not exist or is not valid.
 */
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf-8'));

// One problem for each rule.
const { document } = open(
  'app/templates/Page.ss',
  [
    '<% if Foo %>',
    '<% include Missing %>',
    '<% include PersonBox Nope=1 %>',
    '<script>/\\d/</script>',
    '<!-- a -->',
    '$Titel $Title.RAW',
    '<%t Page.NOPE %>',
    '<% loop $Related %>$Author.Name<% end_loop %>',
  ].join('\n')
);
const { document: php } = open('app/src/New.php', "<?php $this->renderWith('Missing');", 'php');
let project: Project;
/**
 * The severity each rule reports its problem with.
 *
 * @param {DiagnosticLevels} levels - Configured levels.  Without them, each rule uses its
 *   default.
 * @returns {any} Severity by code: 1 error, 2 warning, 3 information, 4 hint.
 */
const severities = (levels?: DiagnosticLevels) =>
  Object.fromEntries(
    [document, php].flatMap((d) => runDiagnostics(d, project, levels)).map((d) => [d.code, d.severity])
  );

describe('diagnostic levels', () => {
  before(async () => {
    project = await indexSite();
  });

  it('uses the defaults when nothing is configured', () => {
    assert.deepStrictEqual(severities(), {
      SS_E001: 1,
      SS_W001: 2,
      SS_W002: 2,
      SS_W003: 2,
      SS_W004: 2,
      SS_W005: 2,
      SS_W006: 2,
      SS_W007: 2,
      SS_H001: 4,
      SS_H002: 4,
    });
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
    /**
     * The default of each setting.
     *
     * @param {[string, { default: string }][]} entries - Settings by name.
     * @returns {{ [k: string]: string; }} Default by name.
     */
    const defaults = (entries: [string, { default: string }][]) =>
      Object.fromEntries(entries.map(([name, { default: level }]) => [name, level]));
    const prefix = 'silverstripe.diagnostics.';
    const settings = Object.entries<{ default: string }>(
      readJson('package.json').contributes.configuration.properties
    ).filter(([name]) => name.startsWith(prefix));

    assert.deepStrictEqual(defaults(settings.map(([name, s]) => [name.slice(prefix.length), s])), expected);
  });
});
