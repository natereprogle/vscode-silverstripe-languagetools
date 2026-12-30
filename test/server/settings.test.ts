/**
 * settings.test.ts — defaults, editor settings and ssconfig.json together.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Connection } from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';

import { ProjectConfig } from '../../src/server/projectConfig';
import { DEFAULTS, SettingsService, applySettings, type SilverStripeSettings } from '../../src/server/settings';

const ROOT = path.join(__dirname, '..', '..', '..');
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf-8'));

type Schema = { type?: string; enum?: unknown[]; default: unknown };
const declared = Object.entries<Schema>(readJson('package.json').contributes.configuration.properties).map(
  ([name, schema]) => ({ name, path: name.split('.').slice(1) as [string, string], schema })
);

const CLIENT_ONLY = ['trace', 'whatsNew'];

/** A valid value that is not the default. */
function otherValue({ type, enum: values, default: current }: Schema): unknown {
  if (values) {
    return values.find((v) => v !== current);
  }
  const kind = Array.isArray(type) ? type[0] : type;
  switch (kind) {
    case 'boolean':
      return !current;
    case 'number':
      return 7;
    case 'string':
      return `${current as string}_other`;
    default:
      return ['other'];
  }
}

/** Sections a project can set.  The rest are up to each person. */
const SHARED = ['diagnostics', 'format', 'extractInclude'];

describe('settings', () => {
  let site: string;
  let projectConfig: ProjectConfig;
  let editor: unknown;
  let html: unknown;
  let service: SettingsService;

  beforeEach(() => {
    site = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-config-'));
    fs.mkdirSync(path.join(site, 'module', 'templates'), { recursive: true });
    projectConfig = new ProjectConfig();
    projectConfig.folders = [site];
    editor = {};
    html = true;
    const connection = { workspace: { getConfiguration: () => Promise.resolve([editor, html]) } };
    service = new SettingsService(connection as unknown as Connection, projectConfig);
    service.hasConfigurationCapability = true;
  });
  afterEach(() => fs.rmSync(site, { recursive: true, force: true }));

  const write = (dir: string, content: unknown): void => {
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    fs.writeFileSync(path.join(site, dir, 'ssconfig.json'), text);
    projectConfig.invalidate();
  };
  const uri = (): string => URI.file(path.join(site, 'module', 'templates', 'A.ss')).toString();
  const forTemplate = (): Promise<SilverStripeSettings> => service.getSettings(uri());

  it('has the same names, values and defaults in package.json, ssconfig.json and the server', () => {
    const { properties } = readJson('schemas/ssconfig.schema.json');
    const inSchema = Object.entries<{ properties?: object }>(properties).flatMap(([section, { properties: p }]) =>
      Object.keys(p ?? {}).map((name) => `silverstripe.${section}.${name}`)
    );
    assert.deepStrictEqual(inSchema.sort(), declared.filter(({ path: [section] }) => SHARED.includes(section)).map(({ name }) => name).sort());

    for (const { name, path: [section, key], schema } of declared) {
      if (SHARED.includes(section)) {
        const shared = properties[section].properties[key] as Schema;
        assert.deepStrictEqual(
          [shared.type, shared.enum, shared.default],
          [schema.type, schema.enum, schema.default],
          name
        );
      }
      if (section !== 'diagnostics' && !CLIENT_ONLY.includes(section)) {
        const defaults = DEFAULTS[section as keyof SilverStripeSettings] as Record<string, unknown>;
        assert.deepStrictEqual(defaults[key], schema.default, name);
      }
    }
  });

  for (const { name, path: [section, key], schema } of declared) {
    if (CLIENT_ONLY.includes(section)) {
      continue;
    }
    const value = otherValue(schema);
    const read = async (): Promise<unknown> =>
      ((await forTemplate())[section as keyof SilverStripeSettings] as Record<string, unknown>)[key];

    if (SHARED.includes(section)) {
      it(`reads ${name} from the editor and from ssconfig.json, which wins`, async () => {
        editor = { [section]: { [key]: value } };
        assert.deepStrictEqual(await read(), value);
        write('', { [section]: { [key]: schema.default } });
        assert.deepStrictEqual(await read(), schema.default);

        editor = {};
        service.invalidate();
        write('', { [section]: { [key]: value } });
        assert.deepStrictEqual(await read(), value);

        // An invalid value leaves the one below it.
        write('', { [section]: { [key]: { not: 'valid' } } });
        assert.deepStrictEqual(await read(), section === 'diagnostics' ? undefined : schema.default);
      });
    } else {
      it(`reads ${name} from the editor only`, async () => {
        editor = { [section]: { [key]: value } };
        write('', { [section]: { [key]: schema.default } });
        assert.deepStrictEqual(await read(), value);
      });
    }
  }

  it('keeps what ssconfig.json leaves out', async () => {
    editor = { format: { maxLineLength: 80, useTabs: true }, diagnostics: { backslashes: 'off' } };
    write('', { format: { useTabs: null }, diagnostics: { htmlComments: 'error' } });
    const { format, diagnostics } = await forTemplate();
    assert.deepStrictEqual([format.maxLineLength, format.useTabs], [80, null]);
    assert.deepStrictEqual(diagnostics, { backslashes: 'off', htmlComments: 'error' });
  });

  it('resolves inherit for auto-closing', async () => {
    const resolved = (): Promise<unknown> => {
      service.invalidate();
      return service.getAutoClose(uri());
    };
    assert.deepStrictEqual(await resolved(), { html: true, silverstripe: true });
    html = false;
    assert.deepStrictEqual(await resolved(), { html: false, silverstripe: false });
    editor = { autoClose: { silverstripeTags: 'enabled' } };
    assert.deepStrictEqual(await resolved(), { html: false, silverstripe: true });
  });

  it('ignores names it does not know', () => {
    assert.deepStrictEqual(applySettings(DEFAULTS, { format: { toString: 1, nope: 2 }, nope: {} }), DEFAULTS);
  });

  describe('ssconfig.json', () => {
    const levels = async () => (await forTemplate()).diagnostics;

    it('is optional, and the nearest one is used', async () => {
      assert.deepStrictEqual(await levels(), {});
      write('', { diagnostics: { backslashes: 'off' } });
      assert.deepStrictEqual(await levels(), { backslashes: 'off' });
      write('module', { diagnostics: { htmlComments: 'error' } });
      assert.deepStrictEqual(await levels(), { htmlComments: 'error' });
    });

    it('may contain comments and other JSON5 syntax, under either name', async () => {
      write('', "{\n  // Ours are fine.\n  diagnostics: { 'htmlComments': 'off', /* later */ },\n}");
      assert.deepStrictEqual(await levels(), { htmlComments: 'off' });
      fs.renameSync(path.join(site, 'ssconfig.json'), path.join(site, 'ssconfig.json5'));
      projectConfig.invalidate();
      assert.deepStrictEqual(await levels(), { htmlComments: 'off' });
    });

    it('is not looked for outside the workspace', async () => {
      write('', { diagnostics: { backslashes: 'off' } });
      projectConfig.folders = [path.join(site, 'module')];
      assert.deepStrictEqual(await levels(), {});
    });

    it('is ignored when it is not usable', async () => {
      const { error } = console;
      console.error = () => undefined;
      try {
        for (const text of ['{ "diagnostics": ', 'null', '[]', '4', '{"diagnostics": 4, "format": null}', '{"diagnostics": {"backslashes": 1}}']) {
          write('', text);
          assert.deepStrictEqual(await forTemplate(), DEFAULTS, text);
        }
      } finally {
        console.error = error;
      }
    });
  });
});
