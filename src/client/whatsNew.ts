/**
 * whatsNew.ts
 *
 * The "What's New" page.  It opens by itself the first time the extension runs
 * and after an update that adds something, and from the Command Palette.
 *
 * Everything on it comes from CHANGELOG.md: the illustrated additions on the left,
 * and every version on the right with a label for each kind of change.  See
 * changelog.ts for how to illustrate one.  The page has no scripts and loads
 * nothing from the internet.
 */

import * as vscode from 'vscode';

import {
  hasNews,
  labelChanges,
  readHighlights,
  readReleases,
  withoutIllustrations,
  type Highlight,
  type Release,
} from './changelog';
import { logError } from './logger';

/** Where the last version shown to the user is remembered. */
const SEEN = 'whatsNew.version';
/** The command that opens the page, also used as the type of its panel. */
const COMMAND = 'silverstripe.whatsNew';
/** Where the links to issues and the full changelog go. */
const REPOSITORY = 'https://github.com/natereprogle/vscode-silverstripe-languagetools';

/** The open page, if any.  There is never more than one. */
let panel: vscode.WebviewPanel | undefined;

/**
 * Registers the command that opens the page.
 *
 * @param {vscode.ExtensionContext} context - The extension's context, which closes the
 *   page on deactivation.
 * @returns {void} Nothing.
 * @throws {Error} When the command exists already.
 */
export function registerWhatsNew(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(COMMAND, () => showWhatsNew(context)),
    {
      /**
       * Closes the page along with the extension.
       *
       * @returns {void} Nothing.
       */
      dispose: () => panel?.dispose() }
  );
}

/**
 * Opens the page if this version has something the user has not been shown.
 *
 * @param {vscode.ExtensionContext} context - The extension's context, for its version and
 *   stored state.
 * @returns {Promise<void>} When the page is open, or need not be. Failures are only
 *   logged.
 */
export async function announceUpdate(context: vscode.ExtensionContext): Promise<void> {
  try {
    const { version } = context.extension.packageJSON as { version: string };
    const seen = context.globalState.get<string>(SEEN);
    if (seen === version) {
      return;
    }
    // A version with only fixes is not worth interrupting anyone for.
    const isNews = hasNews(seen, version, readReleases(await readChangelog(context.extensionUri)));
    // A page that opens by itself would take the focus from the tests.
    if (!isNews || context.extensionMode === vscode.ExtensionMode.Test) {
      return;
    }
    // Saved first, so that a page that fails to open is not tried on every start.
    await context.globalState.update(SEEN, version);
    if (vscode.workspace.getConfiguration('silverstripe').get<boolean>('whatsNew.showAfterUpdates')) {
      await showWhatsNew(context);
    }
  } catch (error) {
    logError("Could not open What's New.", error);
  }
}

/**
 * Opens the page, or brings it to the front if it is already open.
 *
 * @param {vscode.ExtensionContext} context - The extension's context, for its files.
 * @returns {Promise<void>} When the page has its contents.
 * @throws {Error} When the page can't be made.  The empty panel is closed first.
 */
async function showWhatsNew(context: vscode.ExtensionContext): Promise<void> {
  if (panel) {
    panel.reveal();
    return;
  }
  // The page may only load files from these two folders.
  const [icons, images] = ['icons', 'docs/images'].map((p) => vscode.Uri.joinPath(context.extensionUri, p));
  const created = vscode.window.createWebviewPanel(
    COMMAND,
    "What's New in SilverStripe Language Tools",
    vscode.ViewColumn.Active,
    {
      enableCommandUris: ['workbench.action.openSettings', 'extension.open'],
      localResourceRoots: [icons, images],
    }
  );
  // Kept so that asking again shows the same page, until it is closed.
  panel = created;
  created.onDidDispose(() => (panel = undefined));
  created.iconPath = vscode.Uri.joinPath(icons, 'icon.png');
  try {
    created.webview.html = await renderPage(context, created.webview);
  } catch (error) {
    created.dispose();
    throw error;
  }
}

/**
 * The page's HTML.  Its security policy only allows our own images and the one style
 * element that has the nonce.
 *
 * @param {vscode.ExtensionContext} context - The extension's context, for its version and
 *   files.
 * @param {vscode.Webview} webview - The view it will be shown in, which decides the URLs
 *   of the images.
 * @returns {Promise<string>} The complete HTML document.
 * @throws {Error} When the changelog can't be read or its Markdown can't be rendered.
 */
export async function renderPage(context: vscode.ExtensionContext, webview: vscode.Webview): Promise<string> {
  const { id, packageJSON } = context.extension;
  const { version } = packageJSON as { version: string };
  /**
   * The URL by which the page can load one of the extension's files.
   *
   * @param {string[]} path - The parts of the path below the extension's folder.
   * @returns {string} The URL.
   */
  const asset = (...path: string[]): string =>
    webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, ...path)).toString();
  // Everything shown is rendered first, and then put into the template below.
  const releases = readReleases(await readChangelog(context.extensionUri));
  const highlights = readHighlights(releases, version);
  const sections = await Promise.all(
    highlights.map((h) => renderHighlight(h, h.image && asset('docs', 'images', h.image.file)))
  );
  const changes = await Promise.all(releases.map((r) => renderRelease(r, r.version === version, highlights)));
  // Marks the page's own style element as the only one allowed.
  const nonce = crypto.randomUUID();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src 'nonce-${nonce}'">
<title>What's New</title>
<style nonce="${nonce}">${STYLES}</style>
</head>
<body>
<main tabindex="0" aria-label="Highlights">
  <header>
    <img src="${asset('icons', 'icon.png')}" alt="" width="64" height="64">
    <div>
      <h1>What's New in ${version}</h1>
      <p>SilverStripe Language Tools</p>
    </div>
  </header>
  <nav>
    <a class="primary" href="${commandUri('extension.open', id)}">All features</a>
    <a href="${commandUri('workbench.action.openSettings', `@ext:${id}`)}">Settings</a>
    <a href="${REPOSITORY}/issues">Report an issue</a>
  </nav>
  ${sections.join('\n')}
  <footer>
    Shown after updates that add something.
    <a href="${commandUri('workbench.action.openSettings', 'silverstripe.whatsNew.showAfterUpdates')}">Change this</a>
  </footer>
</main>
<aside tabindex="0" aria-label="Changelog">
  <h2>Changelog</h2>
  ${changes.join('\n')}
  <p><a href="${REPOSITORY}/blob/main/CHANGELOG.md">Full changelog</a></p>
</aside>
</body>
</html>`;
}

/**
 * One illustrated addition.
 *
 * @param {Highlight} highlight - What to show.
 * @param {string} source - The URL of its picture, if it has one.
 * @returns {Promise<string>} The HTML of the section.
 * @throws {Error} When the Markdown can't be rendered.
 */
async function renderHighlight({ title, text, image }: Highlight, source?: string): Promise<string> {
  // Titles are not run through the Markdown renderer, so only `code` is handled.
  const heading = escapeHtml(title).replace(/`([^`]+)`/g, '<code>$1</code>');
  return `<section>
    <h2>${heading}</h2>
    ${await renderMarkdown(text)}
    ${image ? `<img src="${source}" alt="${escapeHtml(image.alt)}">` : ''}
  </section>`;
}

/**
 * One version of the changelog, which can be collapsed.
 *
 * @param {Release} release - The version.
 * @param {boolean} isOpen - Whether it starts opened.
 * @param {Highlight[]} highlights - What is shown at the left, so that it is not repeated
 *   here.
 * @returns {Promise<string>} The HTML of the version.
 * @throws {Error} When the Markdown can't be rendered.
 */
async function renderRelease(
  { version, date, markdown }: Release,
  isOpen: boolean,
  highlights: Highlight[]
): Promise<string> {
  // Each kind of change gets a CSS class, which adds the label.
  const parts = await Promise.all(
    labelChanges(withoutIllustrations(markdown, highlights)).map(
      async (part) => `<div class="changes ${part.kind}">${await renderMarkdown(part.markdown)}</div>`
    )
  );
  return `<details${isOpen ? ' open' : ''}>
    <summary><span class="version">${escapeHtml(version)}</span> <time>${escapeHtml(date)}</time></summary>
    ${parts.join('\n')}
  </details>`;
}

/**
 * Uses VS Code's built-in Markdown extension, so no renderer has to be bundled.
 *
 * @param {string} markdown - The text to render.
 * @returns {Thenable<string>} The HTML.
 * @throws {Error} The promise rejects when that extension is turned off.
 */
function renderMarkdown(markdown: string): Thenable<string> {
  return vscode.commands.executeCommand<string>('markdown.api.render', markdown);
}

/**
 * Makes text safe to put in HTML, attributes in double quotes included.
 *
 * @param {string} text - Any text.
 * @returns {string} The text with the special characters as numeric entities.
 */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Packaging renames the file, which matters where file names are case-sensitive.
 *
 * @param {vscode.Uri} root - The extension's folder.
 * @returns {Promise<string>} The contents of the changelog.
 * @throws {Error} When there is none under either name.
 */
async function readChangelog(root: vscode.Uri): Promise<string> {
  /**
   * Reads one file as text.
   *
   * @param {string} name - The file's name.
   * @returns {Promise<string>} Its contents.
   * @throws {Error} When it can't be read.
   */
  const read = async (name: string): Promise<string> =>
    new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, name)));
  try {
    return await read('changelog.md');
  } catch {
    return read('CHANGELOG.md');
  }
}

/**
 * A link that runs a VS Code command.  It must be listed in `enableCommandUris`.
 *
 * @param {string} command - The command's identifier.
 * @param {string} argument - The one argument to run it with.
 * @returns {string} The address for the link.
 */
function commandUri(command: string, argument: string): string {
  return `command:${command}?${encodeURIComponent(JSON.stringify([argument]))}`;
}

/** The page's CSS. Colours come from the user's theme, through VS Code's variables. */
const STYLES = `
* { box-sizing: border-box; }
body { display: grid; grid-template-columns: minmax(0, 1fr) clamp(340px, 34vw, 480px); height: 100vh; margin: 0; padding: 0; font-size: 14px; line-height: 1.6; }
main, aside { overflow-y: auto; }
main { padding: 40px clamp(20px, 4vw, 56px); }
main > * { max-width: 860px; margin-inline: auto; }
header { display: flex; align-items: center; gap: 18px; }
h1 { margin: 0; font-size: 28px; font-weight: 600; line-height: 1.2; }
header p { margin: 4px 0 0; color: var(--vscode-descriptionForeground); }
nav { display: flex; flex-wrap: wrap; gap: 8px; margin-block: 24px 8px; }
nav a { padding: 5px 14px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 4px;
  color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); text-decoration: none; }
nav a:hover { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryHoverBackground); }
nav a.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
nav a.primary:hover { color: var(--vscode-button-foreground); background: var(--vscode-button-hoverBackground); }
:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
section { margin-block: 40px; }
section h2 { margin: 0 0 4px; font-size: 20px; font-weight: 600; }
section p { max-width: 65ch; margin: 0 0 14px; }
section img { display: block; width: 100%; height: auto; border: 1px solid var(--vscode-panel-border); border-radius: 8px; }
code { padding: 1px 4px; border-radius: 3px; color: inherit; background: var(--vscode-textCodeBlock-background); font-family: var(--vscode-editor-font-family); font-size: 0.92em; }
pre { margin: 0 0 14px; padding: 12px 16px; overflow-x: auto; border: 1px solid var(--vscode-panel-border); border-radius: 8px; background: var(--vscode-textCodeBlock-background); line-height: 1.5; }
pre code { padding: 0; background: none; }
footer { color: var(--vscode-descriptionForeground); font-size: 12px; }

aside { padding: 40px 24px 24px; border-left: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
aside h2 { margin: 0 0 12px; font-size: 16px; font-weight: 600; }
details { padding: 12px 0; border-top: 1px solid var(--vscode-panel-border); }
summary { cursor: pointer; }
.version { margin-left: 4px; font-size: 15px; font-weight: 600; }
time { margin-left: 6px; color: var(--vscode-descriptionForeground); }
.changes ul { margin: 0; padding: 0; list-style: none; }
.changes ul ul { padding-left: 16px; list-style: disc; }
.changes > ul > li { margin: 12px 0; }
.changes:is(.new, .changed, .fixed, .removed) > ul > li { position: relative; min-height: 20px; padding-left: 82px; }
.changes > ul > li::before { position: absolute; left: 0; top: 1px; width: 70px; border-radius: 10px;
  color: color-mix(in srgb, var(--kind) 65%, var(--vscode-foreground)); background: color-mix(in srgb, var(--kind) 20%, transparent);
  font-size: 11px; font-weight: 600; line-height: 18px; text-align: center; }
.new { --kind: var(--vscode-charts-green); }
.fixed { --kind: var(--vscode-charts-blue); }
.changed { --kind: var(--vscode-charts-orange); }
.removed { --kind: var(--vscode-charts-red); }
.new > ul > li::before { content: 'New'; }
.fixed > ul > li::before { content: 'Fixed'; }
.changed > ul > li::before { content: 'Changed'; }
.removed > ul > li::before { content: 'Removed'; }

@media (max-width: 860px) {
  body { display: block; height: auto; }
  main, aside { overflow: visible; }
  main { padding-block: 24px; }
  aside { border-top: 1px solid var(--vscode-panel-border); border-left: none; }
}
`;
