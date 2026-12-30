/**
 * whatsNew.ts
 *
 * The "What's New" page.  It opens by itself the first time the extension runs
 * and after an update that adds something, and from the Command Palette.
 *
 * On the left are the pictures from highlights.ts, and on the right is
 * CHANGELOG.md with a label for each kind of change.  The page has no scripts and
 * loads nothing from the internet.
 */

import * as vscode from 'vscode';

import { HIGHLIGHTS, type Highlight } from './highlights';
import { logError } from './logger';

const SEEN = 'whatsNew.version';
const COMMAND = 'silverstripe.whatsNew';
const REPOSITORY = 'https://github.com/natereprogle/vscode-silverstripe-languagetools';

/** The changelog's headings, and the CSS class that labels what is below them. */
const KINDS: Record<string, string> = {
  added: 'new',
  changed: 'changed',
  fixed: 'fixed',
  removed: 'removed',
};

let panel: vscode.WebviewPanel | undefined;

export interface Release {
  version: string;
  date: string;
  markdown: string;
}

export function registerWhatsNew(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(COMMAND, () => showWhatsNew(context)),
    { dispose: () => panel?.dispose() }
  );
}

/** Opens the page if this version has something the user has not been shown. */
export async function announceUpdate(context: vscode.ExtensionContext): Promise<void> {
  try {
    const { version } = context.extension.packageJSON as { version: string };
    const isNews = hasNews(context.globalState.get<string>(SEEN), version);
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

/** Whether `current` is a new major or minor version.  Patches only fix things. */
export function hasNews(seen: string | undefined, current: string): boolean {
  if (!seen) {
    return true;
  }
  const [major, minor] = current.split('.').map(Number);
  const [seenMajor, seenMinor] = seen.split('.').map(Number);
  return major > seenMajor || (major === seenMajor && minor > seenMinor);
}

export function readReleases(changelog: string): Release[] {
  return changelog
    .split(/^(?=## \[)/m)
    .flatMap((markdown) => {
      const heading = /^## \[([^\]]+)\](?:[ \t]*-[ \t]*(.*))?/.exec(markdown);
      return heading
        ? { version: heading[1], date: heading[2]?.trim() ?? '', markdown: markdown.slice(heading[0].length).trim() }
        : [];
    });
}

async function showWhatsNew(context: vscode.ExtensionContext): Promise<void> {
  if (panel) {
    panel.reveal();
    return;
  }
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
 * A version's changes, split by heading so that each part can be labelled.  The
 * highlights stand in for the full list when a version has them.
 */
export function labelChanges(markdown: string): { kind: string; markdown: string }[] {
  const highlights = /^### Highlights\n([\s\S]*?)(?=^### |(?![\s\S]))/m.exec(markdown);
  let above: { depth: number; kind: string }[] = [];
  return (highlights?.[1] ?? markdown).split(/^(?=#{3,} )/m).flatMap((part) => {
    const heading = /^(#+) +(.*)\n?/.exec(part);
    if (!heading) {
      return part.trim() ? [{ kind: '', markdown: part.trim() }] : [];
    }
    const depth = heading[1].length;
    above = above.filter((h) => h.depth < depth);
    const own = KINDS[heading[2].trim().toLowerCase()];
    const kind = own ?? above[above.length - 1]?.kind ?? '';
    above.push({ depth, kind });
    // The label says the same as the heading would.
    const body = (own ? part.slice(heading[0].length) : part).trim();
    return body ? [{ kind, markdown: body }] : [];
  });
}

export async function renderPage(context: vscode.ExtensionContext, webview: vscode.Webview): Promise<string> {
  const { id, packageJSON } = context.extension;
  const { version } = packageJSON as { version: string };
  const asset = (...path: string[]): string =>
    webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, ...path)).toString();
  const releases = await Promise.all(
    readReleases(await readChangelog(context.extensionUri)).map((r) => renderRelease(r, r.version === version))
  );
  const highlights = version.startsWith(`${HIGHLIGHTS.version}.`) ? HIGHLIGHTS.items : [];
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
  ${highlights.map((h) => renderHighlight(h, asset('docs', 'images', h.image))).join('\n')}
  <footer>
    Shown after updates that add something.
    <a href="${commandUri('workbench.action.openSettings', 'silverstripe.whatsNew.showAfterUpdates')}">Change this</a>
  </footer>
</main>
<aside tabindex="0" aria-label="Changelog">
  <h2>Changelog</h2>
  ${releases.join('\n')}
  <p><a href="${REPOSITORY}/blob/main/CHANGELOG.md">Full changelog</a></p>
</aside>
</body>
</html>`;
}

function renderHighlight({ title, text, alt }: Highlight, image: string): string {
  const prose = escapeHtml(text).replace(/`([^`]+)`/g, '<code>$1</code>');
  return `<section>
    <h2>${escapeHtml(title)}</h2>
    <p>${prose}</p>
    <img src="${image}" alt="${escapeHtml(alt)}">
  </section>`;
}

async function renderRelease({ version, date, markdown }: Release, isOpen: boolean): Promise<string> {
  const parts = await Promise.all(
    labelChanges(markdown).map(async (part) => {
      const html = await vscode.commands.executeCommand<string>('markdown.api.render', part.markdown);
      return `<div class="changes ${part.kind}">${html}</div>`;
    })
  );
  return `<details${isOpen ? ' open' : ''}>
    <summary><span class="version">${escapeHtml(version)}</span> <time>${escapeHtml(date)}</time></summary>
    ${parts.join('\n')}
  </details>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Packaging renames the file, which matters where file names are case-sensitive. */
async function readChangelog(root: vscode.Uri): Promise<string> {
  const read = async (name: string): Promise<string> =>
    new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, name)));
  try {
    return await read('changelog.md');
  } catch {
    return read('CHANGELOG.md');
  }
}

function commandUri(command: string, argument: string): string {
  return `command:${command}?${encodeURIComponent(JSON.stringify([argument]))}`;
}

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
