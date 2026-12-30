/**
 * whatsNew.test.ts — when the What's New page opens, and what is on it.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { HIGHLIGHTS } from '../../../src/client/highlights';
import { announceUpdate, hasNews, labelChanges, readReleases, renderPage } from '../../../src/client/whatsNew';

const { Production } = vscode.ExtensionMode;

describe("What's New", function () {
  this.timeout(30_000);

  const extension = vscode.extensions.getExtension('natereprogle.silverstripe-language-tools')!;
  const version: string = extension.packageJSON.version;
  const setting = (value: unknown): Thenable<void> =>
    vscode.workspace
      .getConfiguration('silverstripe')
      .update('whatsNew.showAfterUpdates', value, vscode.ConfigurationTarget.Global);
  const pages = (): vscode.Tab[] =>
    vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => /^What's New/.test(t.label));
  /** VS Code lists a new tab shortly after it opens. */
  const opened = async (): Promise<vscode.Tab[]> => {
    for (let i = 0; i < 50 && pages().length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return pages();
  };
  const close = async (): Promise<void> => {
    await vscode.window.tabGroups.close(pages());
  };
  /** A context that remembers `seen` as the last version shown. */
  const installed = (seen?: string, extensionMode = Production) => {
    const state = new Map<string, unknown>(seen ? [['whatsNew.version', seen]] : []);
    const globalState = {
      get: (key: string) => state.get(key),
      update: async (key: string, value: unknown) => void state.set(key, value),
    };
    const { extensionUri } = extension;
    return { extension, extensionUri, extensionMode, globalState } as unknown as vscode.ExtensionContext;
  };

  before(() => extension.activate());
  afterEach(async () => {
    await close();
    await setting(undefined);
  });

  it('counts major and minor updates as news, but not patches or downgrades', () => {
    assert.ok(hasNews(undefined, '3.1.0'));
    assert.ok(hasNews('3.0.9', '3.1.0'));
    assert.ok(hasNews('3.9.0', '3.10.0'));
    assert.ok(hasNews('3.9.0', '4.0.0'));
    assert.ok(!hasNews('3.1.0', '3.1.0'));
    assert.ok(!hasNews('3.1.0', '3.1.1'));
    assert.ok(!hasNews('4.0.0', '3.9.0'));
  });

  it('opens the first time, and not again', async () => {
    const context = installed();
    await announceUpdate(context);
    const tabs = await opened();
    assert.strictEqual(tabs.length, 1);
    assert.ok(tabs[0].isActive);
    await close();
    await announceUpdate(context);
    assert.strictEqual(pages().length, 0);
  });

  it('can be turned off, and does not catch up when turned on again', async () => {
    const context = installed('1.0.0');
    await setting(false);
    await announceUpdate(context);
    await setting(true);
    await announceUpdate(context);
    assert.strictEqual(pages().length, 0);
  });

  it('opens from the Command Palette, once', async () => {
    await vscode.commands.executeCommand('silverstripe.whatsNew');
    await vscode.commands.executeCommand('silverstripe.whatsNew');
    assert.strictEqual((await opened()).length, 1);
  });

  it('splits the changelog into versions', () => {
    assert.deepStrictEqual(readReleases('# Changelog\n\nIntro\n\n## [2.0.0] - 2026-01-02\n\n### Added\n\n- A\n\n## [1.0.0]\n\n- B\n'), [
      { version: '2.0.0', date: '2026-01-02', markdown: '### Added\n\n- A' },
      { version: '1.0.0', date: '', markdown: '- B' },
    ]);
  });

  it('labels changes by the heading above them', () => {
    const label = (markdown: string): string[] => labelChanges(markdown).map((p) => `${p.kind}: ${p.markdown}`);
    assert.deepStrictEqual(
      label('### Added\n\n- A\n\n#### Tests\n\n- B\n\n### Fixed\n\n- C\n\n### Notes\n\n- D'),
      ['new: - A', 'new: #### Tests\n\n- B', 'fixed: - C', ': ### Notes\n\n- D']
    );
    assert.deepStrictEqual(label('### Highlights\n\n#### Changed\n\n- A\n\n### All changes\n\n- B'), ['changed: - A']);
    assert.deepStrictEqual(label('### Highlights\n\n- A'), [': - A']);
    assert.deepStrictEqual(label('Just text.'), [': Just text.']);
  });

  it('packages every picture it shows', () => {
    const root = extension.extensionPath;
    const packaged = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8').split('\n');
    for (const { image } of HIGHLIGHTS.items) {
      assert.ok(fs.existsSync(path.join(root, 'docs/images', image)), image);
      assert.ok(packaged.includes(`!docs/images/${image}`), image);
    }
  });

  it('shows the highlights and the changelog of this version', async () => {
    const webview = { cspSource: 'test:', asWebviewUri: (uri: vscode.Uri) => uri } as unknown as vscode.Webview;
    const html = await renderPage(installed(), webview);
    assert.ok(html.includes(`What's New in ${version}`));
    assert.strictEqual(html.match(/<section>/g)?.length ?? 0, version.startsWith(`${HIGHLIGHTS.version}.`) ? HIGHLIGHTS.items.length : 0);
    const open = html.match(/<details open>[\s\S]*?<\/details>/g)!;
    assert.strictEqual(open.length, 1);
    assert.ok(open[0].includes(`>${version}<`));
    assert.ok(/class="changes new">[\s\S]*<li[ >]/.test(html));
    assert.ok(html.includes('&lt;% loop %&gt;'));
  });
});
