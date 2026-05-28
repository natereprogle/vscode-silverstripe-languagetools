# SilverStripe Language Tools for VS Code

A VS Code extension that provides first-class support for
**SilverStripe CMS template files** (`*.ss`) — syntax highlighting, smart
completions, hover documentation, auto-closing tags, diagnostics with quick
fixes, formatting, and PHP-backed Go to Definition.

Starting with **v2.0**, every language-domain responsibility moved into a
dedicated **Language Server** that conforms to the Language Server Protocol
(LSP).  The VS Code extension is now a thin client that boots the server,
forwards a couple of editor-only operations (`>`-keystroke auto-close,
command palette entries), and lets the LSP do the heavy lifting.

---

## Architecture overview

```
┌──────────────────────────────┐         ┌──────────────────────────────────┐
│  VS Code extension (client)  │         │  Language Server (LSP, server)   │
│  src/client/                 │         │  src/server/                     │
│  ──────────────────────────  │         │  ──────────────────────────────  │
│  • activates on .ss          │ JSON-RPC│  • diagnostics + code actions    │
│  • spawns server (Node IPC)  │◄───────►│  • completion (SS + HTML/CSS/JS) │
│  • registers commands        │  stdio  │  • hover                         │
│  • bridges `>` keystroke     │         │  • go-to-definition              │
│    to autoCloseTag request   │         │  • formatting (FIX: JS indent)   │
│  • renders LSP traces in     │         │  • PHP indexer (fast-glob + fs)  │
│    one output channel        │         │  • auto-close decision logic     │
└──────────────────────────────┘         └──────────────────────────────────┘
```

The split delivers two concrete benefits:

1. **Language features live in one place.**  Rules, parsers, indexers, and
   formatters never touch a VS Code API — they're pure logic with mocha
   tests that run in milliseconds, no editor required.
2. **The server can move.**  The same `dist/server/server.js` could be
   driven by any LSP-aware client (Neovim, Helix, etc.) without modifying
   the extension code that powers it inside VS Code.

The client bundle is **~350 KB minified**, the server **~1.8 MB**
(includes `vscode-html-languageservice`, `vscode-css-languageservice`,
`vscode-languageserver`, `fast-glob`, `js-beautify`, and every other
runtime dependency).  Everything ships as two self-contained files —
the published `.vsix` is **~500 KB** total and does not need
`node_modules` at runtime.

### Source layout

```
src/
  client/                              # VS Code extension — thin
    extension.ts                       # activate(): boots the LSP, wires commands
    lspClient.ts                       # vscode-languageclient configuration
    commands.ts                        # forceFormat / reindexProject palette entries
    autoCloseBridge.ts                 # `>` keystroke → silverstripe/autoCloseTag
    logger.ts                          # output channel + LSP trace mirroring

  server/                              # Language Server — heavy
    server.ts                          # createConnection + handler wiring
    connection.ts                      # single Connection instance
    documents.ts                       # TextDocuments<TextDocument> store
    settings.ts                        # `silverstripe.*` settings cache
    workspace.ts                       # workspace folders + templates/ cache
    initialization.ts                  # onInitialize / onInitialized lifecycle
    logger.ts                          # structured connection.console logger
    util/
      embeddedRegions.ts               # mode-at-offset + virtual document masking
      offset.ts                        # line / col / position math
    features/
      silverstripe/{keywords,completion,hover}.ts
      embedded/{modeService,htmlMode,cssMode,jsMode}.ts
      autoClose/decideAutoClose.ts     # pure: should we insert a closer?
      formatter/{index,htmlFormatter,ssFormatter,tokenizer}.ts
      diagnostics/
        rules/{commentMasking,ignoreDirectives,types,index,
               unclosedBlockRule,missingDollarRule,
               htmlCommentRule,unresolvedIncludeRule}.ts
        runDiagnostics.ts              # iterate registry, publishDiagnostics
        codeActions.ts                 # quick-fix builder
      definition/resolver.ts           # variable / include / Layout resolver
      indexer/{phpIndexer,ssClassResolver,indexService}.ts

  shared/                              # typed surface used by both halves
    constants.ts                       # VOID_ELEMENTS, DIAGNOSTIC_SOURCE, …
    protocol.ts                        # silverstripe/autoCloseTag + reindex types
```

### Adding a new diagnostic rule

1. Create `src/server/features/diagnostics/rules/myRule.ts`, export a
   constant satisfying `DiagnosticRule` (see `types.ts`).
2. Add it to the `DIAGNOSTIC_RULES` array in `rules/index.ts`.
3. Add a `test/server/diagnostics/myRule.test.ts` covering the pure
   detector.  Nothing else needs to change.

### Adding a new LSP feature

Each feature is wired in **three places**:

1. **Pure logic** under `src/server/features/<feature>/` — no LSP imports.
2. **Handler** under `src/server/handlers/on<Feature>.ts` — translates LSP
   params to feature inputs.
3. **Wire-up** in `src/server/server.ts` — one `connection.on<Foo>(...)`
   line.

---

## What changed in v2

- **Architecture**: monolithic VS Code extension → thin client + LSP server.
- **Bug A fixed**: `<% uncached %>...<% end_uncached %>` was being flagged
  as unclosed.  The closing-tag regex was missing `end_uncached`.  The fix
  lives in
  [`src/server/features/diagnostics/rules/unclosedBlockRule.ts`](src/server/features/diagnostics/rules/unclosedBlockRule.ts);
  regression tests exist at unit, LSP-wire, and extension-host levels.
- **Bug B fixed**: every JavaScript line inside `<script>` was being
  indented identically because the SS indenter trimmed each line and
  re-indented from depth counters, wiping out the per-line whitespace
  that js-beautify had produced.  The fix in
  [`src/server/features/formatter/ssFormatter.ts`](src/server/features/formatter/ssFormatter.ts)
  tracks "inside `<script>`/`<style>`" state and preserves the
  embedded language's own indentation while still adding an outer SS
  depth offset.
- **Embedded languages**: HTML and CSS are now served by
  `vscode-html-languageservice` and `vscode-css-languageservice`
  bundled into the server itself (no more VS Code virtual-document
  delegation).  JavaScript provides keyword-level completion with a
  documented swap-in point for a full TypeScript language service.
- **Logging**: a single
  `SilverStripe Language Tools` output channel surfaces both client
  lifecycle messages and every LSP trace (set
  `silverstripe.trace.server` to `messages` / `verbose` to follow JSON-RPC).

---

## Features

All features from v1 are preserved; the user-facing surface (settings,
commands, keybindings, diagnostic codes) is unchanged.

### Syntax Highlighting (`.ss`)

Full SilverStripe template syntax highlighting, including:

- **Template comments** — `<%-- comment --%>` (visually distinct from HTML `<!-- -->`)
- **Block control tags** — `<% if %>`, `<% else_if %>`, `<% else %>`,
  `<% end_if %>`, `<% with %>`, `<% end_with %>`, `<% loop %>`,
  `<% end_loop %>`, `<% cached %>`, `<% end_cached %>`,
  `<% uncached %>`, `<% end_uncached %>`
- **Include / require directives** — `<% include TemplateName Arg=$Value %>`,
  `<% require css("…") %>`, `<% require javascript("…") %>`
- **Variables** — `$Title`, `$Content.FirstParagraph`,
  `$Date.Format("d/m/Y")`, `$Up.Title`, `$Top.Title`
- **Operators** — `==`, `!=`, `<`, `<=`, `>`, `>=`, `&&`, `||`,
  `and`, `or`, `not`
- **Literals** — strings, numbers, `true` / `false` / `null`

### Auto-close Tags

- **HTML tags** auto-close on `>` (void elements excluded, existing closers
  not duplicated).
- **SilverStripe block tags** auto-close on `%>` — `<% if … %>` inserts
  `<% end_if %>`, and likewise for `loop`, `with`, `cached`, `uncached`.
- The DECISION (what / whether to insert) lives in the language server
  under `features/autoClose/decideAutoClose.ts`.  The EDIT (calling
  `editor.insertSnippet`) stays client-side because it's a VS Code-only
  operation.
- Insertion is merged into the same undo transaction as the triggering
  keystroke.

### Completions

- Inside `<% … %>` — SilverStripe keyword snippets with frequency-ordered
  prioritisation.
- Inside `<script>` — basic JavaScript keyword completion (see
  `features/embedded/jsMode.ts` for the documented TypeScript-LS upgrade
  path).
- Inside `<style>` — full CSS completion via `vscode-css-languageservice`.
- Inside plain HTML — full HTML completion via `vscode-html-languageservice`.

### Hover Documentation

- SilverStripe control keywords — inline documentation for `if`, `loop`, …
- `$Variable` expressions — scope hint and code-style preview.
- HTML / CSS — delegated to the bundled language services.

### Diagnostics and Quick Fixes

| Code      | Severity  | Description                                                                                                                                                                                                                                                                |
| --------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SS_E001` | ⛔ Error   | A block tag (`if`, `loop`, `with`, `cached`, `uncached`) is never closed, or a `<% end_* %>` has no matching opener.  **v2 fixes** `<% end_uncached %>` recognition and masks `<script>` / `<style>` bodies so JS / CSS string literals never trigger spurious detections. |
| `SS_W001` | ⚠️ Warning | A variable inside a block tag is missing the required `$` prefix (e.g. `<% if Foo %>`).                                                                                                                                                                                    |
| `SS_W002` | ⚠️ Warning | An `<% include TemplateName %>` cannot be resolved to an existing `.ss` file.                                                                                                                                                                                              |
| `SS_H001` | 💡 Hint    | An HTML comment (`<!-- … -->`) is used where a SilverStripe template comment (`<%-- … --%>`) would be more appropriate.                                                                                                                                                    |

Comments and the contents of `<script>` / `<style>` blocks are masked
before structural rules run, so commented-out templates and JS / CSS
strings never produce false positives.

#### Quick Fixes

| Fix                                                       | Triggered by               |
| --------------------------------------------------------- | -------------------------- |
| **Add `$` prefix** *(preferred)*                          | `SS_W001`                  |
| **Replace HTML comments: this instance** *(preferred)*    | `SS_H001`                  |
| **Replace HTML comments: all instances in file**          | `SS_H001`                  |
| **Suppress: add ignore comment for this line**            | Any                        |
| **Suppress: wrap selection with disable/enable comments** | Any (multi-line selection) |
| **Suppress: disable all diagnostics in this file**        | Any                        |

#### Ignore Directives

| Directive                                 | Effect                                                         |
| ----------------------------------------- | -------------------------------------------------------------- |
| `<%-- silverstripe-ignore file --%>`      | **Must be on line 1.** Suppresses all diagnostics in the file. |
| `<%-- silverstripe-ignore next-line --%>` | Suppresses diagnostics on the following line.                  |
| `<%-- silverstripe-ignore disable --%>`   | Suppresses from this line downward.                            |
| `<%-- silverstripe-ignore enable --%>`    | Re-enables a preceding `disable`.                              |

### Go to Definition

`Cmd+Click` / `F12` on a template variable or include name navigates to its
PHP or template source.  Requires `silverstripe.index.enabled = true`.

Resolution order — see [`src/server/features/definition/resolver.ts`](src/server/features/definition/resolver.ts):

1. `<% include TemplateName %>` → resolved against all workspace `templates/` dirs.
2. `$Layout` → sibling `Layout/<ClassName>.ss` template.
3. `<%-- used-by: path/to/File.php --%>` directive on line 1 — restricts the lookup.
4. Convention → infer the PHP FQCN from the template path, walk the class hierarchy.
5. Chained variables (`$Page.Title`) → resolve `Page`'s return type, then look up `Title` in that type's hierarchy.
6. Global fallback → all matching members in the index.

### PHP Indexer

The indexer runs entirely server-side using `fast-glob` + Node `fs`.  It
persists `phpIndex.json` to the storage directory the client sends in
`initializationOptions.storagePath` (i.e. VS Code's
`context.globalStorageUri`).

- **Auto-detection** of SilverStripe projects via `composer.json`.
- **Cache load-then-refresh** so startup is instant when a cache exists.
- **Incremental updates** on PHP saves.
- **Debounced reindex** of PHP files related to a saved `.ss` template
  (2 second debounce, coalesced).
- **Manual rebuild** via the **SilverStripe: Re-index SilverStripe Project**
  command — sends a custom `silverstripe/reindex` request to the server.

### Formatting

The formatter is a pure pipeline running in the LSP — see
[`src/server/features/formatter/index.ts`](src/server/features/formatter/index.ts):

1. Normalise CRLF → LF.
2. Optionally move inline SS block tags onto their own lines.
3. **Protect** SS tokens with HTML-safe placeholders (tokenizer.ts).
4. Run js-beautify on the protected source (htmlFormatter.ts) — with
   explicit `js` and `css` sub-options derived from the user's
   tab/indent settings so `<script>` and `<style>` honour the same style.
5. **Restore** SS tokens.
6. Apply `applySSIndentation` — adds one indent level per open
   `if` / `loop` / `with` / `cached` block, **preserving the per-line
   whitespace inside `<script>` / `<style>` that js-beautify produced**
   (the Bug B fix).
7. Trim trailing whitespace, restore CRLF if needed.

Formatting is **idempotent** — running it twice produces identical output
(covered by `test/server/formatter/ssFormatter.test.ts`).

---

## Installation

1. Install from the VS Code Marketplace (search for **SilverStripe Language Tools**), **or**
2. Download the `.vsix` package and run:
   ```
   code --install-extension silverstripe-language-tools-*.vsix
   ```

---

## Usage

### Format a `.ss` file

Open any `.ss` file and use **Format Document** (`Shift+Alt+F` / `⇧⌥F`).

### Format an `.html` file with SilverStripe syntax

1. Open the HTML file.
2. Command Palette (`Ctrl+Shift+P` / `⌘⇧P`).
3. Run **SilverStripe: Format as SilverStripe/HTML Template**.

### Enable PHP indexing (Go to Definition)

On the first `.ss` file you open in a SilverStripe project the extension
prompts to enable indexing.  You can also flip
`silverstripe.index.enabled` directly in settings, or run
**SilverStripe: Re-index SilverStripe Project** from the palette.

---

## Commands

| Command ID                    | Title                                              | Description                                                                 |
| ----------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------- |
| `silverstripe.forceFormat`    | SilverStripe: Format as SilverStripe/HTML Template | One-shot format of the active `.html` file using the SilverStripe pipeline. |
| `silverstripe.reindexProject` | SilverStripe: Re-index SilverStripe Project        | Sends a `silverstripe/reindex` request to the server.                       |

---

## Extension Settings

### Formatter

| Setting                                      | Type              | Default  | Description                                                                        |
| -------------------------------------------- | ----------------- | -------- | ---------------------------------------------------------------------------------- |
| `silverstripe.format.indentSize`             | `number \| null`  | `null`   | Spaces per indent level.  `null` inherits `editor.tabSize`.                        |
| `silverstripe.format.useTabs`                | `boolean \| null` | `null`   | Hard-tab indentation.  `null` inherits `editor.insertSpaces`.                      |
| `silverstripe.format.controlBlocksOnOwnLine` | `boolean`         | `true`   | Move inline `<% if %>`, `<% loop %>`, etc. onto their own lines before formatting. |
| `silverstripe.format.wrapAttributes`         | `string`          | `"auto"` | js-beautify attribute-wrapping strategy.                                           |
| `silverstripe.format.maxLineLength`          | `number`          | `0`      | Column at which attributes wrap.  `0` means no limit.                              |
| `silverstripe.format.endWithNewline`         | `boolean`         | `true`   | Ensure file ends with a newline.                                                   |
| `silverstripe.format.preserveNewlines`       | `boolean`         | `true`   | Preserve blank lines (one consecutive blank line is kept).                         |

### Auto-close Tags

| Setting                                   | Type     | Default     | Allowed values                   | Description                                                                              |
| ----------------------------------------- | -------- | ----------- | -------------------------------- | ---------------------------------------------------------------------------------------- |
| `silverstripe.autoClose.htmlTags`         | `string` | `"inherit"` | `enabled`, `disabled`, `inherit` | Auto-close HTML tags on `>`.  `inherit` delegates to VS Code's `html.autoClosingTags`.   |
| `silverstripe.autoClose.silverstripeTags` | `string` | `"inherit"` | `enabled`, `disabled`, `inherit` | Auto-close SS block tags on `%>`.  `inherit` delegates to the resolved `htmlTags` value. |

### PHP Indexer

| Setting                             | Type              | Default                                               | Description                                                            |
| ----------------------------------- | ----------------- | ----------------------------------------------------- | ---------------------------------------------------------------------- |
| `silverstripe.index.enabled`        | `boolean \| null` | `null`                                                | Enable PHP indexing.  `null` = one-time prompt pending.                |
| `silverstripe.index.includeVendor`  | `boolean`         | `false`                                               | Also index PHP files inside `vendor/`.                                 |
| `silverstripe.index.exclude`        | `string[]`        | `["**/node_modules/**", "**/cache/**", "**/.git/**"]` | Glob patterns to exclude.                                              |
| `silverstripe.index.includeFolders` | `string[]`        | `[]`                                                  | When non-empty, **only** these workspace-relative folders are indexed. |

### LSP tracing

| Setting                     | Type     | Default | Description                                                                                                               |
| --------------------------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `silverstripe.trace.server` | `string` | `"off"` | `"off"` / `"messages"` / `"verbose"` — controls how much of the LSP JSON-RPC traffic is mirrored into the output channel. |

---

## Developing

### Prerequisites

- Node.js ≥ 20
- npm ≥ 10

### Layout

```
src/client/        VS Code extension
src/server/        Language server
src/shared/        Types + constants shared by both halves
test/server/       Mocha pure-logic suite (no VS Code, no LSP)
test/integration/  Spawn the server as a child process, drive via JSON-RPC
test/client/       @vscode/test-electron — boots a real VS Code instance
```

### Scripts

| Command                    | Effect                                                                           |
| -------------------------- | -------------------------------------------------------------------------------- |
| `npm run check-types`      | TypeScript type-check for both client and server projects.                       |
| `npm run compile`          | check-types + build both `dist/client/extension.js` and `dist/server/server.js`. |
| `npm run watch`            | esbuild + tsc in watch mode for live development.                                |
| `npm run test:server`      | 97 pure-logic unit tests, < 100 ms.                                              |
| `npm run test:integration` | 9 LSP-wire integration tests (spawns the compiled server).                       |
| `npm run test:client`      | 6 extension-host tests via `@vscode/test-electron`.                              |
| `npm test`                 | All three suites in sequence.                                                    |
| `npm run package`          | Production build with minification.                                              |
| `npm run package:vsix`     | Produce a `.vsix` for marketplace upload.                                        |

### Debugging

Press **F5** ("Run Extension") to launch an Extension Development Host
with the LSP wired up.  Server-side logs and LSP trace messages appear in
**Output → SilverStripe Language Tools**.  Set
`silverstripe.trace.server` to `verbose` to see every JSON-RPC frame.

To attach a debugger to the LSP server itself, the client launches it
with `--inspect=6009` when running in debug — attach VS Code's Node
debugger to that port.

### Testing the bug regressions specifically

```sh
# Both bugs at unit level
npx mocha out-test/test/server/diagnostics/unclosedBlock.test.js
npx mocha out-test/test/server/formatter/ssFormatter.test.js

# Both bugs at LSP-wire level
npx mocha out-test/test/integration/suite/diagnostics.lsp.test.js
npx mocha out-test/test/integration/suite/formatting.lsp.test.js
```

---

## Known Limitations

1. **JavaScript completion inside `<script>` is keyword-only.**  Upgrading
   to a full TypeScript Language Service is a documented one-file swap
   in `features/embedded/jsMode.ts`.
2. **Inline SS tags inside HTML attribute values are not re-indented.**
3. **Deeply nested parentheses in method arguments may not tokenise correctly.**
   `$Var.Method("text with (nested) parens")` — the variable regex stops
   at the first `)`.
4. **`.html` files remain under the built-in HTML language server.**  Only
   the opt-in formatting command is available on `.html`.
5. **Grammar injections into embedded CSS/JS are not implemented.**  SS
   variables inside `<style>` or `<script>` blocks are not highlighted.

---

## License

MIT — see [LICENSE](LICENSE.md).

---

## A note from the author

Hi there! I'm Nate, the author of this extension. It's pretty easy to see that, just by reading the codebase, this extension was created with AI. Specifically, it was created using Claude Code.

I have my own opinions about Agentic Programming (a developer should never create a project using agentic programming without understanding it and being able to work on it themselves in the future, and the project shouldn't die if AI disappeared tomorrow), but I understand not everyone has the same beliefs. I work with SilverStripe daily, and unfortunately there aren't any "great" extensions out there. The best extension that exists hasn't been updated in some time and lacks a **lot** of features you'd see in modern language extensions.

I have absolutely no experience with VSCode extensions or Language Servers, so I used Claude Code to help me write this. I wanted to be transparent about my use of AI because, while I typically don't "vibecode", this project is an exception to that rule, and I know that too much AI slop exists out there that it puts a bad taste in many developer's mouths. However, do note that, since I use this extension daily, it does get my support, and will continue to do so until a better extension comes along or I stop using SilverStripe. 

If you have any questions or issues, please let me know in a GitHub Issue. There is also an `AGENTS.md` in this repo so you can work on it yourself with your own AI devtool if you prefer. 

Thanks for giving this extension a chance! If you want to see some of my other (**non-vibecoded** 😉😋) projects that I use daily, check out [ddev-datagrip](https://github.com/natereprogle/ddev-datagrip), a DDEV Add-On for opening DataGrip just like `ddev sequelace`, `ddev dbeaver`, and others.

- Nate