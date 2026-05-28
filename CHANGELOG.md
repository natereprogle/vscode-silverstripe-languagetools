# Changelog

All notable changes to **SilverStripe Language Tools** are documented in
this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/).

## [2.0.0] - 2026-05-28

### Highlights

- **Architectural rewrite**: every language-domain feature (diagnostics,
  completion, hover, go-to-definition, formatting, PHP indexing,
  auto-close) now lives in a dedicated Language Server that conforms to
  the **Language Server Protocol**.  The VS Code extension is a thin
  client that boots the server and forwards editor-only operations.
- **Two long-standing bugs fixed.**  Diagnostic `SS_E001` no longer
  false-flags `<% uncached %>...<% end_uncached %>` (Bug A) and the
  formatter no longer flattens JavaScript inside `<script>` to a single
  indent level or mangles CSS inside `<style>` (Bug B).
- **Self-contained `.vsix`**: every runtime dependency is bundled into
  the two output files; the published package dropped from ~14 MB to
  **~500 KB**.
- **131 automated tests** across three independent suites: server
  unit (pure logic), LSP-wire integration (spawned server child
  process), and extension-host (real VS Code via `@vscode/test-electron`).

### Added

#### Architecture & build

- New thin VS Code client under `src/client/` - boots the LSP, owns the
  output channel, registers commands, and bridges the `>` keystroke
  through a custom request.
- New Language Server under `src/server/` - handlers in
  `src/server/handlers/`, pure feature logic under
  `src/server/features/`, shared utilities in `src/server/util/`.
- Shared types under `src/shared/`:
  - `constants.ts` - `VOID_ELEMENTS`, `DIAGNOSTIC_SOURCE`, language ID.
  - `protocol.ts` - `AutoCloseTagRequest` and `ReindexRequest` custom
    LSP request types.
- Two-bundle esbuild pipeline (`dist/client/extension.js`,
  `dist/server/server.js`) with `mainFields: ['module', 'main']` so
  ESM-flavoured language services (`vscode-html-languageservice`,
  `vscode-css-languageservice`) bundle correctly.
- `nodenext` module resolution under TypeScript strict mode.
- Per-target tsconfigs: `tsconfig.client.json`, `tsconfig.server.json`,
  `tsconfig.test-server.json`, `tsconfig.test-client.json`.

#### Embedded language support

- HTML completion/hover served by **`vscode-html-languageservice`**
  (the same library VS Code uses internally for `.html`).
- CSS completion/hover served by **`vscode-css-languageservice`**.
- Basic JavaScript keyword completion in `<script>` blocks via
  `features/embedded/jsMode.ts`, with a documented upgrade path to a
  full TypeScript Language Service.
- TextMate grammar injections for `L:text.html.silverstripe source.css`
  and `L:text.html.silverstripe source.js` so SilverStripe `<% %>`
  blocks and `<%-- ... --%>` comments are syntax-highlighted **inside
  `<script>` and `<style>` blocks**.

#### Tooling

- New npm scripts: `test:server`, `test:integration`, `test:client`,
  and `test` (runs all three in sequence).
- `silverstripe.trace.server` setting (`off` / `messages` / `verbose`)
  for inspecting LSP JSON-RPC traffic in the output channel.
- `AGENTS.md` at the repo root - instructions for AI coding agents
  (Claude Code, OpenAI Codex, Cursor, Aider) describing hard rules,
  testing strategy, common gotchas, and code-style conventions.

#### Tests

- **Server unit suite** (`test/server/`, 116 tests): pure-logic
  coverage for every diagnostic rule, the formatter pipeline, the
  PHP indexer, the SS class resolver, the definition resolver
  helpers, auto-close decisions, embedded-region detection, and the
  grammar injection wiring.
- **Integration suite** (`test/integration/`, 9 tests): spawns the
  compiled server as a child process and exercises it through
  `vscode-languageserver-protocol`.  Covers diagnostics, completion,
  formatting, and the custom auto-close request - including BUG A
  and BUG B regressions end-to-end on the wire.
- **Client/extension-host suite** (`test/client/`, 6 tests):
  `@vscode/test-electron` boots a real VS Code, activates the
  extension, and verifies command registration and full
  diagnostic plumbing (incl. BUG A regression on the host side).
- Fixture template at `test/fixtures/templates/script-with-ss-tags.ss`
  exercising every formatter failure mode: outer `<% with %>`, SS
  tags inside `<script>`, SS tags inside `<style>`, multi-line
  variable continuations, nested function expressions,
  `<%-- ... --%>` template comments, and tab-indented input.

### Changed

- **README.md** rewritten end-to-end for the v2 architecture: client/
  server diagram, source layout, "adding a new rule" and "adding a
  new LSP feature" guides, bug-fix file pointers, and the new test
  triage scripts.
- **Formatter pipeline** simplified:
  - js-beautify configured with `templating: ['erb']`, which treats
    anything between `<%` and `%>` as opaque at every formatting
    level (HTML, JS sub-formatter, CSS sub-formatter).  SilverStripe
    tags now pass through js-beautify natively.
  - `tokenizer.ts` reduced to a documented passthrough - `protect()`
    no longer rewrites SS tokens because js-beautify handles them
    directly; `restore()` still understands the legacy placeholder
    shapes for back-compat.
  - js-beautify `js` sub-format option exposes
    `max_preserve_newlines: 10` so authoring-style blank-line section
    breaks in `<script>` survive formatting.
  - js-beautify `content_unformatted: ['style']` makes every `<style>`
    body opaque, avoiding the CSS sub-formatter's mis-tokenisation
    of SS tags.
- **`applySSIndentation`** distinguishes `<script>` (js-beautify ran,
  apply `ssDepth × indentStr` offset on top of original whitespace)
  from `<style>` (content unformatted, emit verbatim - the user's
  whitespace is the final whitespace).
- **`.vscodeignore`** rewritten:
  - **Adds** `node_modules/` (no longer needed at runtime, was the
    main contributor to package bloat).
  - Adds `test/`, `out-test/`, `out-test-client/`, `tmp/`,
    `**/*.map`, `tsconfig*.json`, `eslint.config.mjs`,
    `package-lock.json`, `AGENTS.md`.
- **`.gitignore`** rewritten to cover the new build artefacts
  (`out-test/`, `out-test-client/`, `test/tmp/`).
- Extension version bumped from **1.0.0 → 2.0.0** (breaking
  architectural change; user-visible features and settings remain
  unchanged).
- `package.json` `main` field points to `./dist/client/extension.js`.
- Activation events extended with `workspaceContains:**/*.ss` so the
  extension starts up correctly in projects opened without an `.ss`
  file already on screen.

### Fixed

- **Bug A - `SS_E001` false positive on `<% uncached %>` blocks.**
  The closing-tag regex in
  `src/server/features/diagnostics/rules/unclosedBlockRule.ts` was
  `end_(if|loop|with|cached)`; it now includes `end_uncached`.  The
  `CLOSE_KEYWORD` map was also adjusted so `<% uncached %>` is
  matched by `<% end_uncached %>` (not `<% end_cached %>`).
- **Bug A hardening - false positives from string literals.**
  Diagnostic rules now mask the contents of `<script>` and `<style>`
  blocks alongside HTML and SS template comments, so block-tag-looking
  text inside JavaScript or CSS string literals never triggers an
  unclosed-block diagnostic.
- **Bug B - JS lines inside `<script>` flattened to one indent**.  The
  original `applySSIndentation` pass called `.trim()` on every line
  and re-indented purely from stack depths, wiping out the per-line
  indentation js-beautify had produced inside `<script>`.  The new
  pass tracks "inside embedded host" state and preserves js-beautify's
  whitespace while still applying the surrounding SS-block offset.
- **Bug B v2 - SS placeholder leakage inside `<script>` as
  `< !--__SSBLK_N__-- >`.**  The previous tokenizer wrapped SS
  block tags in HTML-comment placeholders.  js-beautify's JavaScript
  sub-formatter re-tokenised those comments as JS (HTML comments
  aren't valid JS), the restore step couldn't find them, and the
  mangled text leaked into the output.  Switching js-beautify to
  `templating: ['erb']` makes the beautifier treat `<% ... %>` (and
  `<%-- ... --%>`, since `--%>` ends with `%>`) as opaque at every
  level, eliminating the need for placeholders entirely.
- **Blank lines inside `<script>` no longer collapsed.**  The
  embedded JS sub-format's `max_preserve_newlines` was raised from
  `1` to `10` so multi-line authoring section breaks survive.
- **CSS selector glued onto preceding `<% if %>` line inside
  `<style>`.**  js-beautify's CSS sub-formatter treats an opaque
  ERB token followed by a newline and a selector as a single chained
  selector.  `content_unformatted: ['style']` skips the CSS
  sub-formatter for `<style>` bodies entirely, preserving the user's
  layout verbatim.
- **`<vsce package>` previously shipped ~14 MB of `node_modules`.**
  esbuild was externalising six packages (`vscode-html-languageservice`,
  `vscode-css-languageservice`, `vscode-languageserver*`, `vscode-uri`,
  `fast-glob`, `js-beautify`) because the UMD wrappers used
  AMD-style dynamic `require` that esbuild couldn't follow.  Setting
  `mainFields: ['module', 'main']` makes esbuild resolve those
  packages through their ESM entries instead, which bundle cleanly.
  All externals removed; `.vsix` dropped to **498 KB**.

### Removed

- Old monolithic `src/extension.ts`, `src/logger.ts`, `src/constants.ts`,
  `src/embedded/`, `src/formatter/`, `src/indexer/`, `src/providers/`,
  and `src/test/` - relocated under `src/client/`, `src/server/`,
  `src/shared/`, and `test/` per the new architecture.
- Virtual document scheme for embedded language delegation
  (`silverstripe-embedded-content://`, `silverstripe-embedded-hover://`).
  The LSP now serves embedded languages directly via the bundled
  language services; virtual documents are no longer needed.
- HTML-comment placeholder strategy in `tokenizer.ts`
  (`<!-- __SSBLK_N__ -->`, etc.) - replaced by ERB templating in
  js-beautify.

### Migration notes (for downstream contributors)

- The user-facing surface is unchanged.  Every setting key, command
  ID, diagnostic code, and `silverstripe-ignore` directive from v1
  still works in v2.
- Build / dev workflow: `npm run watch` still launches a watching
  dev loop; F5 in VS Code still attaches to the Extension
  Development Host.  The LSP server is now spawned automatically by
  the client - to attach a Node debugger to it, point at port 6009.
- Test layout: pure-logic tests moved from `src/test/suite/` to
  `test/server/<topic>/`; the existing
  `languageConfiguration.test.ts` lives in `test/client/suite/`.
- `AGENTS.md` is the authoritative on-ramp for new contributors and
  AI agents - read it before making a non-trivial change.

## [1.0.0] - prior release

Initial monolithic VS Code extension.  All features (diagnostics,
completion, hover, formatter, go-to-definition, auto-close, PHP
indexer) lived directly in the extension host.  Superseded by 2.0.0.

[2.0.0]: https://github.com/natereprogle/vscode-silverstripe-languagetools/releases/tag/v2.0.0
[1.0.0]: https://github.com/natereprogle/vscode-silverstripe-languagetools/releases/tag/v1.0.0
