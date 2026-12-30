# AGENTS.md

Guidance for AI coding agents (Claude Code, OpenAI Codex, Cursor, etc.)
working on this repository.  Read this file in full before making changes.

---

## What this project is

A VS Code extension that provides language support for SilverStripe
template files (`*.ss`).  As of **v2.0** it is split into:

1. **VS Code extension client** — `src/client/`.  Thin: boots the LSP,
   forwards editor-only operations.
2. **Language Server** — `src/server/`.  Owns every "language-domain"
   responsibility (diagnostics, completion, hover, definition,
   formatting, PHP indexing).  Pure logic where possible; uses
   `vscode-languageserver/node`, **not** the `vscode` package.
3. **Shared protocol** — `src/shared/`.  Constants and the typed
   request/notification surface that links the two halves.

Read `README.md` and the file-level docstrings on `server.ts`, `context.ts`,
`project.ts`, `templateModel.ts` and `extension.ts` for an architectural tour.

---

## Hard rules

These are the things that most often go wrong when an agent edits this
repository.  Internalise them before any change.

1. **The server must NEVER import `vscode`.**  It runs in a separate
   Node child process and has no access to the VS Code extension host
   API.  If you find yourself reaching for `vscode.workspace.*`,
   `vscode.window.*`, `vscode.Range`, etc. inside `src/server/`, you're
   in the wrong file.  Use the LSP equivalents from
   `vscode-languageserver/node` and `vscode-languageserver-textdocument`.

2. **The client must NEVER import `src/server/`.**  That would pull
   server dependencies into the extension bundle.  When the two halves
   need to share a type or constant, put it in `src/shared/`.

3. **Feature logic lives under `src/server/features/<feature>/` and never
   touches the connection.**  It may use LSP *types*, but takes everything it
   needs as arguments.  `src/server/server.ts` connects each request to its
   feature.  This is what keeps the unit tests fast and editor-independent.

4. **Adding a new diagnostic = touching one registry file.**  Append
   to `src/server/features/diagnostics/rules/index.ts`, and list its
   setting in `package.json` and `schemas/ssconfig.schema.json`.  A rule checks
   templates unless it sets `language: 'php'`.  The runner in
   `runDiagnostics.ts` picks it up automatically.  If you find yourself
   editing `runDiagnostics.ts` or `codeActions.ts` to add a rule, stop —
   you're doing it wrong.

5. **Tests live in `test/`, not next to source.**  The three suites
   (`test/server/`, `test/integration/`, `test/client/`) each compile
   with their own `tsconfig.test-*.json` and run in distinct
   environments — see the "Testing" section below.

6. **Do NOT commit files in `dist/`, `out-test/`, `out-test-client/`,
   `.vscode-test/`, `tmp/`, or `test/tmp/`.**  They are build artefacts
   and are already in `.gitignore`.

7. **Everything is bundled — `node_modules` does not ship.**  Both
   `dist/client/extension.js` and `dist/server/server.js` are
   self-contained.  `esbuild.js` sets `mainFields: ['module', 'main']`
   on the server build so packages that ship both UMD and ESM
   (`vscode-html-languageservice`, `vscode-css-languageservice`) are
   resolved through their ESM entry — the UMD wrappers' AMD-style
   `define(["require", "exports", "./relative/path"], …)` cannot be
   followed by esbuild and was the original reason for the previous
   `external: [...]` list, which is now empty.  `.vscodeignore`
   excludes `node_modules/`.  The published `.vsix` is ~1.3 MB, over half of it pictures.
   If you add a new runtime dependency, **try to bundle it first**.
   Only externalise if `esbuild` truly can't follow the import graph;
   in that case add the package to both `esbuild.js`'s `external`
   array AND remove `node_modules/` from `.vscodeignore`.

8. **Some past bugs have regression tests at several levels.**  If you touch
   `unclosedBlockRule.ts` / `util/ssTags.ts` or `ssFormatter.ts`, make sure
   these still pass:
   - Unit:  `test/server/diagnostics/unclosedBlock.test.ts`
            `test/server/util/ssTags.test.ts`
            `test/server/formatter/ssFormatter.test.ts`
   - LSP:   `test/integration/suite/diagnostics.lsp.test.ts`
            `test/integration/suite/formatting.lsp.test.ts`
   - Host:  `test/client/suite/activation.test.ts`

9. **Follow SilverStripe's own parser.**  When unsure whether template syntax
   is valid, check `SSTemplateParser.peg` in `silverstripe/framework`.  Blocks
   pair by nesting, never by indentation, and only `<%-- --%>` disables a tag.

---

## Build and test commands

Run from the repository root.  Node ≥ 20, npm ≥ 10.

| Command | Effect |
| --- | --- |
| `npm install` | Install dependencies — required after dep bumps. |
| `npm run check-types` | TypeScript type-check both client and server projects.  No emit. |
| `npm run compile` | check-types + dev build (sourcemaps on, no minify). |
| `npm run package` | Production build with minification (`dist/**/*`). |
| `npm run watch` | esbuild + tsc in watch mode. |
| `npm run test:server` | Unit tests; run in well under a second. |
| `npm run test:integration` | LSP-wire tests; spawns `dist/server/server.js`, so build first. |
| `npm run test:client` | Tests inside a real VS Code via `@vscode/test-electron`; build first. |
| `npm test` | All three suites in sequence. |
| `npm run lint` | oxlint. |
| `npm run package:vsix` | Produce a `.vsix` artefact. |

**Always run `npm run check-types` after a change** before declaring it
done.  TypeScript is set to `"moduleResolution": "nodenext"` and
`"module": "nodenext"` — this catches many ESM/CJS interop bugs that
`node`/`node10` resolution masks.

**Always run the full `npm test` before declaring a change done** if
your change touches anything under `src/`.  If you have to skip a
suite because of environment constraints (no GUI for the client
tests), say so explicitly in your hand-off message.

---

## Project layout cheat-sheet

```
src/
  client/                              VS Code extension
    extension.ts                       activate(): boots LSP, wires commands
    lspClient.ts                       client configuration and file watchers
    commands.ts                        forceFormat, reindexProject
    includes.ts                        prompts for Extract to include; shows references
    surround.ts                        inserts the blocks of Surround with
    related.ts                         Go to Template or PHP Class
    templateMap.ts                     the Template Map view
    embeddedScript.ts                  asks VS Code's JavaScript support inside <script>
    autoCloseBridge.ts                 `>` keystroke -> silverstripe/autoCloseTag
    indexPrompt.ts                     asks whether to index a project
    indexStatus.ts                     indexing progress in the status bar
    trace.ts                           applies silverstripe.trace.server
    whatsNew.ts                        the What's New page, made from CHANGELOG.md
    changelog.ts                       reads it; explains how to illustrate a change (pure)
    logger.ts                          shared "SilverStripe Language Tools" channel
  server/                              Language Server
    server.ts                          capabilities and every request handler
    context.ts                         connection, documents, settings, project
    settings.ts                        silverstripe.* cache
    projectConfig.ts                   ssconfig.json: a project's levels and formatting
    logger.ts                          structured connection.console.* logger
    util/
      ssTags.ts                        tag scanner and block matcher (pure)
      embeddedRegions.ts               mode-at-offset + virtual-doc masking (pure)
      codeTokens.ts                    strings and comments in JS and CSS (pure)
      offset.ts                        line/col/position math (pure)
    features/
      indexer/
        project.ts                     builds the indexes and keeps them current
        phpParser.ts                   one PHP file -> classes and members (pure)
        phpText.ts                     brackets, strings and comments in PHP (pure)
        phpExpressions.ts              what a PHP method returns or passes on, as a tree (pure)
        typeInference.ts               follows those trees through the index to a type
        phpIndex.ts                    all classes; loads vendor classes lazily
        templateIndex.ts               all templates and who includes whom
        translationIndex.ts            strings in lang/*.yml
        usageIndex.ts                  where templates use each PHP member
      template/
        templateModel.ts               which class and scope applies at an offset
        lookup.ts                      parses $Foo.Bar(1).Baz
        bareNames.ts                   variables written without a `$`
        scopedLookups.ts               every variable with the scopes it is read in
        {annotations,builtins,includeArguments,memberNames,translate}.ts
      silverstripe/{keywords,completion,hover,definition,signatureHelp}.ts
      silverstripe/{phpTemplates,relatedFiles}.ts   template names in PHP; there and back
      silverstripe/{inlayHints,codeLens,references,symbols,templateMap}.ts
      refactor/                        Extract to include, create a missing include, Surround with
      embedded/{modeService,linkedTags,htmlMode,cssMode,jsMode}.ts
      folding/folding.ts               what can be collapsed
      autoClose/decideAutoClose.ts     insert what closer, if any
      formatter/{index,htmlFormatter,htmlTokens,ssFormatter,embeddedCode,edits}.ts
      diagnostics/{runDiagnostics,codeActions}.ts, rules/
  shared/
    constants.ts                       VOID_ELEMENTS, DIAGNOSTIC_SOURCE, etc.
    protocol.ts                        AutoCloseTagRequest, ReindexRequest types

test/
  server/        Mocha, pure logic.  No VS Code, no LSP child process.
  integration/   Mocha; spawns dist/server/server.js, drives JSON-RPC over stdio.
  client/        @vscode/test-electron; downloads VS Code and runs the real extension host.
  fixtures/site/ A small SilverStripe project used by the server and wire tests.
```

The build outputs:

```
dist/client/extension.js           — bundled extension entrypoint
dist/server/server.js              — bundled LSP entrypoint
out-test/                          — compiled server + integration tests for mocha
out-test-client/                   — compiled client tests for vscode-test-electron
```

---

## Testing strategy

There are **three tiers** with distinct guarantees.  When adding tests
for a change, pick the lowest tier that can prove correctness:

1. **`test/server/` — pure-logic mocha (preferred).**  No VS Code, no
   LSP child process; the only I/O is reading `test/fixtures/`.  Tests run in tens of milliseconds.  Use this for any
   change in `src/server/features/**` that is pure logic — diagnostics,
   formatting, indexer parsing, definition resolver helpers.

2. **`test/integration/` — LSP wire protocol.**  Spawns the compiled
   `dist/server/server.js` as a child process and drives it via
   `vscode-languageserver-protocol`.  Use this when you need to verify
   that the LSP request/response *contract* is correct — for new
   custom requests, or when a refactor touches handler wiring.

3. **`test/client/` — extension host via `@vscode/test-electron`.**
   Downloads a real VS Code and loads the extension.  Slow (~5–10 s
   per run).  Use this only for genuine VS Code-integration concerns:
   activation events, command registration, settings flow, real
   `vscode.languages.getDiagnostics()` polling.

When you fix a bug, **add a regression test at the lowest meaningful
tier** so future agents can't regress it without noticing.

---

## Common gotchas

### "I edited a server file and the client tests broke"

The test suites' compilation paths are different.  Client tests are
compiled with `tsconfig.test-client.json`; server + integration with
`tsconfig.test-server.json`.  If you create an import in `src/server/`
that accidentally pulls in `vscode`, the integration tests still pass
because they ignore module resolution failures at runtime — only the
type-check (`npm run check-types`) and the bundled production build
will surface the mistake.  Always run `check-types`.

### "esbuild bundled my new dep and now `require` fails at runtime"

The package probably ships UMD with an AMD-style `define()` wrapper
that uses dynamic `require2` calls esbuild can't follow.  First, check
whether the package has an ESM build (`"module": "..."` in its
package.json or an `"./import"` entry under `exports`) — the
server build already sets `mainFields: ['module', 'main']` to prefer
ESM, so most modern packages bundle correctly.  If only a UMD build
exists, add the package to the `external` array in `esbuild.js`
(server context only — the client context externalises `vscode`
alone) AND remove `node_modules/` from `.vscodeignore` so the
unbundled module ships in the `.vsix` at runtime.

Verify with:

```sh
node esbuild.js && echo 'Content-Length: 0' | timeout 2 node dist/server/server.js --stdio
```

A successful run prints a `window/logMessage` JSON-RPC frame.  A
require failure shows the unresolved path.

### "I added an LSP feature but the extension doesn't see it"

Three places must be in sync:

1. The feature in `src/server/features/`.
2. The `connection.on<X>(...)` handler in `src/server/server.ts`.  Wrap it in
   `withTemplate`, or `withDocument` if it also answers for PHP files.
3. The capability flag in the `onInitialize` response in the same file — VS Code only sends requests for
   capabilities the server advertised.

### "I changed a setting but the server didn't notice"

The settings service caches per scope, and `onDidChangeConfiguration` in
`server.ts` clears that cache.  Read settings through `settings.getSettings()`
when you need them rather than keeping a copy.

### "My diagnostic shows up in tests but not in the editor"

Diagnostics run when a document opens or changes, and again for every open
document when the index changes.  If nothing appears, check that the document's
`languageId` is `silverstripe`.

### "What can an include see?"

The current item, and loop variables such as `$Pos`.  Not `$Up`, `$Top`, or the
arguments given to the template around it (`SSViewer_DataPresenter` starts each
include with only its own).  `TemplateModel.inferScope` and `extractInclude.ts`
both depend on this.

### "My rule reports things that are fine"

A rule that says something is *missing* must first know everything it could come
from.  Check `Scope.partial` and `PhpIndex.isFullyKnown`, and stay quiet if in doubt.

### "Can my rule use an inferred type?"

No.  `Type.isInferred` means it was worked out from code by `typeInference.ts`, or
reached through something that was.  That is good enough for a hint but not for a
warning, so rules skip it.

### "The PHP indexer doesn't find my files"

All PHP in the workspace is indexed except `vendor/`, whose classes are loaded
through Composer's PSR-4 map when first referred to.  Check
`silverstripe.index.exclude` and `includeFolders`, and that
`vendor/composer/installed.json` exists.  Files outside every workspace folder
are not indexed.

---

## Code-style conventions

- **TypeScript strict mode.**  `strict: true` in `tsconfig.json`.  Do
  not weaken it.  Avoid `any`; prefer `unknown` plus a narrow cast or
  type guard.
- **Module resolution** is `nodenext` — relative imports use `.js`
  extensions when targeting ESM, but this project compiles to CJS so
  TypeScript handles the extension automatically.  Don't second-guess
  the imports your tools generate.
- **Naming.**  Diagnostic codes follow `SS_<severity-letter><three-digit>`
  (`SS_E001`, `SS_W001`, `SS_H001`).  Per-feature constants exported
  from a rule file follow `CODE_<NAME>` (`CODE_MISSING_DOLLAR`).
- **Comments.**  File-level docstrings explain *why* a module exists
  and how it fits.  Docstrings must include parameter types, return types,
  and exceptions.  Use inline comments to explain code so cognitive load
  remains low.
- **No emojis in source.**  They sneak into log messages and confuse
  greps.  Markdown documentation may use them sparingly.
- **Logging.**  Use the structured logger
  (`logInfo` / `logError`) with a context object, not
  `console.log`.  Logs flow to the user's "SilverStripe Language
  Tools" output channel via the LSP transport.  `info` is for
  lifecycle events and `error` for failures.

---

## Workflow for a typical change

When working on this codebase, follow this order:

1. **Read the relevant file-level docstrings.**  The architecture is
   documented inline; do not invent a design from the README alone.
2. **Identify which tier of the architecture you're touching** — pure
   logic, LSP handler (`server.ts`), extension client.  See "Hard rules" #1–#4.
3. **Make the change.**
4. **Run `npm run check-types`.**  Fix every error before proceeding.
5. **Add or extend tests at the lowest meaningful tier** — see
   "Testing strategy".
6. **Run the full `npm test`.**  All three suites must pass.
7. **If you touched the build setup, run `npm run package`** to
   confirm the production bundles still emit and the externalised
   dependencies still resolve.

---

## Things NOT to do

- Don't send HTML or CSS through VS Code virtual documents.  The server answers
  those with bundled `vscode-html-languageservice` and
  `vscode-css-languageservice`.  JavaScript is the one exception: see
  `src/client/embeddedScript.ts`.
- Don't bundle the `typescript` package into the server.  VS Code already has it,
  and `embeddedScript.ts` uses that copy.
- Don't add `--no-verify`, `--no-gpg-sign`, or any other hook-bypass
  flag to git operations.
- Don't move the bug-fix sites (`unclosedBlockRule.ts` and
  `ssFormatter.ts`).  Their locations are referenced from the regression tests.
- Don't change the diagnostic codes (`SS_E001`, `SS_W001`, `SS_W002`,
  `SS_W003`, `SS_W004`, `SS_W005`, `SS_W006`, `SS_W007`, `SS_H001`, `SS_H002`).  External tooling and the user's existing
  `silverstripe-ignore` directives reference them by name.
- Don't *remove* `node_modules/` from `.vscodeignore` unless you also
  externalise a runtime dependency from `esbuild.js`.  As of v2 the
  server bundles every runtime dep into `dist/server/server.js`, so
  the `.vsix` is ~1.3 MB; shipping `node_modules` again would re-add
  ~10 MB of pre-bundled JavaScript for no benefit.

---

## When in doubt

- Read the closest file-level docstring.
- Run `npm run check-types && npm test`.
- Prefer adding a test over deleting one.  If a test seems wrong,
  surface the reasoning in your hand-off message rather than silently
  removing it.
