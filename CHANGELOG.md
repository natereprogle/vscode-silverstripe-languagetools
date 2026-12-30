# Changelog

All notable changes to **SilverStripe Language Tools** are documented in
this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/).

## [3.1.2] - 2026-12-30

### Changed

- **Indexing progress is in the status bar**, followed by what was found for a few
  seconds.  Re-index Project no longer shows a message when it is done.
- The source code is documented throughout, for anyone who wants to contribute.

### Fixed

- The position of a PHP interface whose name is part of the word `interface`, such as
  `face`, was a few characters off.

## [3.1.1] - 2026-12-30

### Added

- **`customise()` data in templates.**  Completion, types, hover and Go to Definition
  for what PHP passes with `customise()`, `renderWith($template, $data)`, or by
  returning it from a controller action.  With this, `App/Archive.ss` offers `$Posts`
  and knows that each one is a `Post`.  A name given in several places with different
  types shows as `mixed`.

  ```php
  return $this->customise([
      'Posts' => Post::get()->sort('Created DESC'),
  ])->renderWith('App/Archive');
  ```

- **Types of methods that don't declare one.**  They are worked out from what the
  method returns, and are never used for a warning.  With this, `<% loop $LatestPosts %>`
  shows `Post`.

  ```php
  public function getLatestPosts()
  {
      return $this->Posts()->limit(3);
  }
  ```

- `@var` above a PHP property gives its type.

### Changed

- **What's New** is made from this changelog, and also opens after a patch that adds
  something.

### Fixed

- `@return T`, `class-string<T>` and `array<int, array{...}>` are no longer taken for
  classes.

## [3.1.0] - 2026-12-29

### Added

- **Extract to include.**  Select some markup and move it to its own file.  Anything the
  include can't reach by itself, such as `$Up.Title`, is passed for you.  Folders,
  naming, arguments and more are set with `silverstripe.extractInclude.*`, or for the
  whole project in `ssconfig.json`.

  ![Part of a loop moves to a new file, and an include tag takes its place](docs/images/extract-include.gif)

- **Unknown variables are pointed out.**  A misspelled variable prints nothing, so it is
  easy to miss.  `SS_H002` reports names the class does not have, with a fix when there
  is a close match.

  ![$Titel is reported as unknown, and a quick fix changes it to $Title](docs/images/quick-fix.gif)

- **Inline types** in `<% loop %>`, `<% with %>`, `<% if %>` and `<% else_if %>`, and
  optionally after printed variables.  Cmd or Ctrl+click one to open its class.

  ![A template with the type shown after each loop, with and if](docs/images/inline-types.png)

- **Links between PHP and templates.**  Templates show what renders and includes
  them, and PHP classes and members show which templates use them.

  ![A PHP class with "Used in 2 templates" above its fields](docs/images/php-links.png)

- **Go to Template or PHP Class.**  Press `Alt+O`, or `Ctrl+Option+O` on a Mac, to go
  from a template to the PHP that renders it, and again to go back.  From an include, it
  goes to the templates that include it.

  ![A template switches to the renderWith() call that names it, and back again](docs/images/go-to-template.gif)

- **Surround with.**  Select some markup and wrap it in `if`, `loop`, `with` or `cached`
  from the lightbulb, then type the condition.  It also works inside attributes.

  ![A paragraph is wrapped in an if block, and $Summary is typed as its condition](docs/images/surround-with.gif)

- **Template map.**  `SilverStripe Templates` in the Explorer maps every class to its
  templates and includes, and lists templates that may be unused.

  ![The template map, with classes, includes and a template that may be unused](docs/images/template-map.png)

- **Find All References** for variables, includes and PHP members.
- **Template names in PHP**: completion and Go to Definition in calls such as
  `renderWith('App/Card')`.
- **Outline, breadcrumbs, and templates in Go to Symbol in Workspace.**
- **Translations**: completion, hover and Go to Definition for `<%t %>`.
- `SS_W004` reports text fields printed without the right escaping.
- `SS_W005` reports translations with no text to show.
- `SS_W006` reports include arguments that the include never uses.
- `SS_W007` reports PHP that renders a template which does not exist.
- A quick fix that creates a missing include (`SS_W002`).
- **What's New**, a page that opens after an update that adds something.  Turn it off
  with `silverstripe.whatsNew.showAfterUpdates`.
- Completion for `<%t`, `require themedCSS`, `require themedJavascript` and
  `base_tag`.

### Fixed

- **Arguments no longer leak into nested includes.**  If `Page` passes `Heading` to
  `PersonBox`, and that includes `Card`, `$Heading` is not available in `Card`
  unless it is passed again.  Completion used to offer it.
- Templates with a hyphen in their name, or rendered as `Includes/Name`, are linked to
  the PHP that renders them.
- A template rendered by a page's controller also offers the page's members.
- Hover and Go to Definition work on every name without a `$` in a condition, not
  only the first.

## [3.0.0] - 2026-12-29

### Highlights

#### Added

- **Templates know their classes.**  Completion, hover, Go to Definition and
  parameter hints work out which PHP class renders a template and follow `loop`,
  `with`, `$Up`, `$Top` and method chains.  `@used-by` and `@var` comments fill in
  what can't be detected.
- **HTML tags are renamed in pairs.**  Changing `<h1>` to `<h2>` changes its closing
  tag too.
- **Backslash warnings (`SS_W003`).**  SilverStripe silently removes single
  backslashes, which breaks regular expressions and escaped quotes in scripts.
- **Configurable diagnostics**, and an `ssconfig.json` to share diagnostic levels and
  formatting with everyone on a project.
- **CSS formatting** in `<style>`, around the directives in it.

#### Changed

- **Indexing looks after itself.**  Answer the prompt once, and the index follows every
  change.  In 2.0.0 the prompt was missing, so indexing never started.
- **Tags in HTML comments, `<script>` and `<style>` are now checked**, because
  SilverStripe runs them.  Existing templates may show new, genuine errors.
- **Highlighting is rewritten** for conditions, include arguments and method calls.

#### Fixed

- **False "no matching open tag found" errors** in templates that were correct.
- **Closing tags are added again** when you type `>`, for HTML and SilverStripe.
- **Formatting no longer breaks working code.**  It could split `{$Variable}` in
  scripts, and rewrote text in `<pre>`, `<textarea>` and class attributes.
- **JavaScript completion in `<script>` works again**, using VS Code's own support.
- **Closing tags stay visible when code is collapsed**, and block tags no longer fill
  the minimap with large labels.

### All changes

#### Added

##### Completion, hover and navigation

- Templates are linked to classes through their path, page types and their
  controllers, `renderWith()` calls, and the templates that include them.
- Completion after `$` and `.`, with each member's type.  2.0.0 offered nothing after
  `$` in HTML, and block keywords after `$` inside a tag.
- Scope is followed through `loop`, `with`, `$Up`, `$Top` and chains such as
  `$Posts.First.Writer.Name`.  Loop variables such as `$Pos` are only offered inside
  loops.
- Members from `$db`, `$casting`, relations, getters, traits, extensions applied in
  PHP or YAML, and `@property` / `@method` annotations.
- `@var` comments declare a template's variables, with optional types and
  descriptions.
- `@used-by` comments name the PHP that renders a template, anywhere in the file.
  `used-by:` on line 1 still works.
- Completion for include names, and for the arguments an include uses.
- Completion puts the closing tag of the current block first.
- Parameter hints inside `$Method(...)`, including nested calls and attributes.
- Hover shows a variable's type and where it comes from, and works outside
  `<% %>`.
- Framework and module classes load when they are first needed, without
  `silverstripe.index.includeVendor`.

##### Diagnostics and quick fixes

- `SS_W003` reports backslashes that SilverStripe removes from scripts, styles and
  HTML attributes, and a backslash at the end of any line, which makes SilverStripe
  drop the rest of the template or fail to render it.
- Quick fixes that escape one string's backslashes, or all of them in the file.
- A quick fix that adds every missing `$` in the file (`SS_W001`).
- `silverstripe.diagnostics.*` sets each diagnostic to `off`, `hint`, `information`,
  `warning` or `error`.

##### Editing

- HTML opening and closing tags are renamed together, from either end
  (`silverstripe.autoRename.htmlTags`).
- Folding for blocks, HTML elements, multi-line tags and comments, and brackets in
  scripts and styles.
- The formatter lays out CSS in `<style>`.  2.0.0 left it as it was.

##### Sharing settings

- `ssconfig.json` (or `ssconfig.json5`) sets `diagnostics` and `format` for a
  project.  It takes precedence over VS Code's settings, may contain comments, and
  applies as soon as it is saved.  The nearest one above a template is used.
- Completion and checking for `ssconfig.json` in the editor.

##### Development

- Continuous integration for pull requests and `main`: lint, build, all tests, and
  packaging.
- A publish workflow that runs the same checks, then publishes that exact package
  through trusted publishing when a version tag is pushed.
- Tests that type into, format and collapse templates in a real VS Code, and that run
  the server against a small SilverStripe site.

#### Changed

- Once enabled, the index follows file changes, including those made outside
  the editor, branch switches and Composer updates.
- The indexing prompt asks once per project, and can turn indexing on for all of them.
  In v1 it asked only once ever, so later projects were not indexed.
- **SilverStripe: Re-index SilverStripe Project** offers to turn indexing on when it is
  off, instead of reporting 0 classes.
- PHP is indexed anywhere in the workspace.  2.0.0 only looked in `app/`, `src/`,
  `themes/` and `mysite/`.
- `silverstripe.index.includeFolders` only affects PHP.  Templates are always indexed.
- **SilverStripe: Re-index SilverStripe Project** also reports the number of
  templates.
- Tags inside HTML comments, `<script>` and `<style>` are checked for missing closing
  tags.  Only `<%-- --%>` disables a tag, as in SilverStripe.
- `SS_W001` checks every part of a condition, so it may find more in existing
  templates.
- Rewritten highlighting covers comparisons and chains, every kind of include
  argument, nested method arguments, `{$Variable}` braces, translations, custom
  blocks and annotations, also inside HTML attributes.
- Each branch of an `if` collapses on its own.
- Runtime and development dependencies are updated to their latest versions, including
  TypeScript 7, js-beautify 2 and the VS Code language client 12.
- ESLint is replaced by oxlint, as typescript-eslint does not support TypeScript 7.

#### Fixed

##### Diagnostics

- `SS_E001` reported correct blocks whose tags were indented differently, because it
  paired tags by indentation as well as nesting.
- `SS_E001` reported a closing tag as unmatched when its opening tag was inside an
  HTML comment.
- `SS_E001` reported cache blocks closed by another cache block's tag, such as
  `<% cached %>` with `<% end_cacheblock %>`, which SilverStripe allows.
- `SS_E001` missed unclosed `cacheblock`, `control` and custom blocks.
- `SS_E001` underlined the wrong tag when a line had several of the same kind.
- `SS_W001` asked for a `$` on `true` and `false`, and on `if` and `unless` in
  `<% cached if $A %>`.
- `SS_W001` missed every variable after the first in a condition, such as `Bar` in
  `<% if $Foo && Bar %>`.
- `SS_W002` reported includes that exist in installed modules, or in deeply nested
  `templates` folders.
- `SS_W002` stayed after the missing template was created, until the file was edited.

##### Quick fixes

- "Suppress: wrap selection" put its closing comment on the end of the last line when
  the file had no final newline.
- "Suppress: wrap selection" added extra blank lines when the selection started on a
  blank line.
- "Replace HTML comments: all instances" also replaced comments you had suppressed.
- Replacing an HTML comment that contained a template comment ended the new comment
  too early, which showed the rest of it on the page.

##### Completion, hover and Go to Definition

- JavaScript completion had been reduced to a list of keywords.  Your own variables,
  browser APIs, hover and parameter hints are back.
- CSS completion offered selectors instead of properties after a variable, as in
  `width: {$Width}px;`, and inside a rule such as `.item-$ID { }`.
- An emoji earlier in the file shifted positions inside `<style>` and `<script>`,
  because it was counted as one character instead of two.  Completion then suggested
  the wrong things.
- Completing a tag that already had its `%>` added a second one.
- Hovering a word inside a string, such as `"loop"`, described it as a tag.
- Go to Definition did not find `$db` fields, relations declared without the `array`
  type, trait or extension members, `readonly` classes, or any class after the first
  in a file.
- Go to Definition did not work on calls with nested parentheses.
- Go to Definition did not find includes from installed modules.
- `used-by` ignored paths that contained a hyphen.

##### Formatter

- `{$Variable}` in scripts was split over several lines, which stopped SilverStripe
  from recognising it.
- Text in `<pre>` and `<textarea>` was re-indented, and lost its trailing spaces.
- Tags inside an attribute were moved onto their own lines, which added line breaks to
  the attribute, as in `class="a <% if $B %>c<% end_if %>"`.
- Tags inside template comments were split onto their own lines.
- Multi-line comments and include arguments lost their indentation.
- Directives in scripts ignored the indentation of the code around them.
- `cacheblock` and custom blocks were not indented.
- Tags containing a `%`, such as `<% if $A == "50%" %>`, were not moved onto their own
  lines like other tags.

##### Typing and folding

- Typing `>` did not add a closing tag, because the server was asked before it had
  received the `>`.
- A new element directly before its parent's closing tag was treated as already
  closed, as with a `<div>` inside a `<div>`.
- Elements with directives in their attributes were not closed.
- Closing tags were added in lower case, which breaks SVG elements such as
  `<clipPath>`.
- A block that was already closed further down could get a second closing tag.
- `cacheblock` and custom blocks were not closed.
- Pressing Enter did not indent after a tag containing a `%`, or between
  `<% cacheblock %>` and its closing tag.
- `<% else %>` and `<% else_if %>` did not line up with their `<% if %>` as you typed.
- Collapsing a block hid its closing tag.
- Block tags appeared as large labels in the minimap.

##### Indexing

- The prompt to turn on indexing is back.  It was lost in 2.0.0, so Go to Definition
  found nothing in PHP until you changed the setting.
- PHP changes were ignored until the project was re-indexed or VS Code restarted.
- Folders added to the workspace were not indexed.
- All projects shared one cache file, so classes from another project could appear
  while indexing.

##### Extension

- `silverstripe.trace.server` had no effect.
- Errors from other extensions were written to this extension's log.
- The published package included tests, source maps and build configuration.

#### Removed

- The on-disk index cache.  Indexing is fast enough not to need it.
- The unused v1 source files and tests.

## [2.0.0] - 2026-05-28

### Highlights

- **Architectural rewrite**: every language-domain feature (diagnostics,
  completion, hover, go-to-definition, formatting, PHP indexing,
  auto-close) now lives in a dedicated Language Server that conforms to
  the **Language Server Protocol**.  The VS Code extension is a thin
  client that boots the server and forwards editor-only operations.
- **Two long-standing bugs fixed.**  Diagnostic `SS_E001` no longer
  false-flags `<% uncached %>...<% end_uncached %>` and the
  formatter no longer flattens JavaScript inside `<script>` to a single
  indent level or mangles CSS inside `<style>`.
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
  formatting, and the custom auto-close request end-to-end on
  the wire.
- **Client/extension-host suite** (`test/client/`, 6 tests):
  `@vscode/test-electron` boots a real VS Code, activates the
  extension, and verifies command registration and full
  diagnostic plumbing on the host side.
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

- **`SS_E001` false positive on `<% uncached %>` blocks.**
  The closing-tag regex in
  `src/server/features/diagnostics/rules/unclosedBlockRule.ts` was
  `end_(if|loop|with|cached)`; it now includes `end_uncached`.  The
  `CLOSE_KEYWORD` map was also adjusted so `<% uncached %>` is
  matched by `<% end_uncached %>` (not `<% end_cached %>`).
- **False positives from string literals.**
  Diagnostic rules now mask the contents of `<script>` and `<style>`
  blocks alongside HTML and SS template comments, so block-tag-looking
  text inside JavaScript or CSS string literals never triggers an
  unclosed-block diagnostic.
- **JS lines inside `<script>` flattened to one indent**.  The
  original `applySSIndentation` pass called `.trim()` on every line
  and re-indented purely from stack depths, wiping out the per-line
  indentation js-beautify had produced inside `<script>`.  The new
  pass tracks "inside embedded host" state and preserves js-beautify's
  whitespace while still applying the surrounding SS-block offset.
- **SS placeholder leakage inside `<script>` as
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
