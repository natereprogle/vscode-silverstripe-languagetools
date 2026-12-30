/**
 * whatsNew.test.ts — when the What's New page opens, and what is on it.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import {
  hasNews,
  labelChanges,
  readHighlights,
  readReleases,
  withoutIllustrations,
} from '../../../src/client/changelog';
import { announceUpdate, renderPage } from '../../../src/client/whatsNew';

// The page never opens by itself in test mode, so the tests pretend otherwise.
const { Production } = vscode.ExtensionMode;

describe("What's New", function () {
  this.timeout(30_000);

  const extension = vscode.extensions.getExtension('natereprogle.silverstripe-language-tools')!;
  const version: string = extension.packageJSON.version;
  const changelog = readReleases(fs.readFileSync(path.join(extension.extensionPath, 'CHANGELOG.md'), 'utf8'));
  /**
   * Changes whether the page opens after updates.
   *
   * @param {unknown} value - The setting, or undefined for the default.
   * @returns {Thenable<void>} Resolves once it is saved.
   */
  const setting = (value: unknown): Thenable<void> =>
    vscode.workspace
      .getConfiguration('silverstripe')
      .update('whatsNew.showAfterUpdates', value, vscode.ConfigurationTarget.Global);
  /**
   * The open What's New tabs.
   *
   * @returns {vscode.Tab[]} All of them.
   */
  const pages = (): vscode.Tab[] =>
    vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => /^What's New/.test(t.label));
  /**
   * VS Code lists a new tab shortly after it opens.
   *
   * @returns {Promise<vscode.Tab[]>} The open pages, or an empty list if none opened in
   *   time.
   */
  const opened = async (): Promise<vscode.Tab[]> => {
    for (let i = 0; i < 50 && pages().length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return pages();
  };
  /**
   * Closes every open page.
   *
   * @returns {Promise<void>} Resolves once they are closed.
   */
  const close = async (): Promise<void> => {
    await vscode.window.tabGroups.close(pages());
  };
  /**
   * A context that remembers `seen` as the last version shown.
   *
   * @param {string} seen - That version, or undefined for a new installation.
   * @param {vscode.ExtensionMode} extensionMode - How VS Code says the extension is run.
   * @returns {vscode.ExtensionContext} A context with only what the page needs.
   */
  const installed = (seen?: string, extensionMode = Production) => {
    const state = new Map<string, unknown>(seen ? [['whatsNew.version', seen]] : []);
    const globalState = {
      /**
       * Reads from the stand-in for global state.
       *
       * @param {string} key - Name of the value.
       * @returns {unknown} The value, or undefined.
       */
      get: (key: string) => state.get(key),
      /**
       * Saves to the stand-in for global state.
       *
       * @param {string} key - Name of the value.
       * @param {unknown} value - The value.
       * @returns {Promise<undefined>} Resolves at once.
       */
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

  it('counts every update that adds something as news, but not fixes or downgrades', () => {
    // `3.10.0` is above `3.9.2` to check that versions are not compared as text.
    const releases = readReleases(
      [
        '## [Unreleased]\n\n### Added\n\n- Z',
        '## [3.10.0]\n\n### Added\n\n- A',
        '## [3.9.2]\n\n### Fixed\n\n- B',
        '## [3.9.1]\n\n### Added\n\n- C',
        '## [3.9.0]\n\n### Highlights\n\n#### Added\n\n- D\n',
      ].join('\n\n')
    );
    /**
     * Whether an update would show the page.
     *
     * @param {string | undefined} seen - Last version shown, or undefined.
     * @param {string} current - Version now installed.
     * @returns {boolean} True if there is news.
     */
    const news = (seen: string | undefined, current: string): boolean => hasNews(seen, current, releases);
    assert.ok(news(undefined, '3.9.2'));
    assert.ok(news('3.8.0', '3.9.0'));
    assert.ok(news('3.9.0', '3.9.1'));
    assert.ok(news('3.9.0', '3.9.2'), 'skipped a version that added something');
    assert.ok(news('3.9.2', '3.10.0'));
    assert.ok(!news('3.9.1', '3.9.2'));
    assert.ok(!news('3.10.0', '3.10.0'));
    assert.ok(!news('3.10.0', '3.9.2'));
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
    /**
     * Each part of a changelog entry with the label it gets.
     *
     * @param {string} markdown - The entry.
     * @returns {string[]} `kind: markdown` for each part.  The kind is empty for text
     *   without a
     * label.
     */
    const label = (markdown: string): string[] => labelChanges(markdown).map((p) => `${p.kind}: ${p.markdown}`);
    assert.deepStrictEqual(
      label('### Added\n\n- A\n\n#### Tests\n\n- B\n\n### Fixed\n\n- C\n\n### Notes\n\n- D'),
      ['new: - A', 'new: #### Tests\n\n- B', 'fixed: - C', ': ### Notes\n\n- D']
    );
    assert.deepStrictEqual(label('### Highlights\n\n#### Changed\n\n- A\n\n### All changes\n\n- B'), ['changed: - A']);
    assert.deepStrictEqual(label('### Highlights\n\n- A'), [': - A']);
    assert.deepStrictEqual(label('Just text.'), [': Just text.']);
  });

  it('illustrates additions that have a name, and a picture or code', () => {
    // `$&` has a meaning in replacements, so it shows whether text is put back unchanged.
    const added = [
      '- **Use `loop`.**  First\n  line.\n\n  ![Alt $& text](docs/images/a.gif)',
      '- **Packaged**: text.\n\n  ![B](https://github.com/x/y/raw/HEAD/docs/images/b-1.png)',
      "- **Code.**  See:\n\n  ```php\n  if ($a) {\n      b('$&');\n  }\n  ```",
      '- **No picture.**  Text.',
      '- No name.\n\n  ![C](docs/images/c.png)',
    ].join('\n\n');
    // Seen from 2.1.1, this has a newer version, a fix, an earlier minor version that
    // still counts, and an old major version that does not.
    const releases = readReleases(
      `## [2.2.0]\n\n### Added\n\n- **Newer.**\n\n  ![](docs/images/n.png)\n\n## [2.1.1]\n\n### Added\n\n${added}\n\n` +
        '### Fixed\n\n- **Fix.**\n\n  ![D](docs/images/d.png)\n\n' +
        '## [2.1.0]\n\n### Added\n\n- **Earlier.**  E.\n\n  ![E](docs/images/e.png)\n\n' +
        '## [2.0.0]\n\n### Added\n\n- **Old.**\n\n  ![F](docs/images/f.png)\n'
    );
    const highlights = readHighlights(releases, '2.1.1');
    assert.deepStrictEqual(
      highlights.map(({ title, text, image }) => [title, text, image?.file, image?.alt]),
      [
        ['Use `loop`', 'First\nline.', 'a.gif', 'Alt $& text'],
        ['Packaged', ': text.', 'b-1.png', 'B'],
        ['Code', "See:\n\n```php\nif ($a) {\n    b('$&');\n}\n```", undefined, undefined],
        ['Earlier', 'E.', 'e.png', 'E'],
      ]
    );
    assert.strictEqual(
      withoutIllustrations(releases[1].markdown, highlights),
      '### Added\n\n- **Use `loop`.**  First\n  line.\n\n- **Packaged**: text.\n\n- **Code.**  See:\n\n' +
        '- **No picture.**  Text.\n\n- No name.\n\n### Fixed\n\n- **Fix.**'
    );
  });

  it('packages every picture it shows', () => {
    const root = extension.extensionPath;
    // `.vscodeignore` leaves out all pictures but those listed with a `!`.
    const packaged = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8').split('\n');
    const pictures = readHighlights(changelog, version).flatMap(({ image }) => image?.file ?? []);
    for (const file of pictures) {
      assert.ok(fs.existsSync(path.join(root, 'docs/images', file)), file);
      assert.ok(packaged.includes(`!docs/images/${file}`), file);
    }
  });

  it('shows the highlights and the changelog of this version', async () => {
    const webview = { cspSource: 'test:', /** Leaves URIs as they are.  @param {vscode.Uri} uri - URI of a file.  @returns {vscode.Uri} The same URI. */ asWebviewUri: (uri: vscode.Uri) => uri } as unknown as vscode.Webview;
    const html = await renderPage(installed(), webview);
    assert.ok(html.includes(`What's New in ${version}`));
    assert.strictEqual(html.match(/<section>/g)?.length ?? 0, readHighlights(changelog, version).length);
    assert.ok(!/<img|<pre/.test(html.slice(html.indexOf('<aside'))), 'illustrations are not repeated');
    // Only the installed version starts out expanded.
    const open = html.match(/<details open>[\s\S]*?<\/details>/g)!;
    assert.strictEqual(open.length, 1);
    assert.ok(open[0].includes(`>${version}<`));
    assert.ok(/class="changes new">[\s\S]*<li[ >]/.test(html));
    assert.ok(html.includes('&lt;% loop %&gt;'));
  });
});
