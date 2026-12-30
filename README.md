# SilverStripe Language Tools for VS Code

Language support for **SilverStripe CMS templates** (`*.ss`): highlighting,
completion, inline types, parameter hints, hover, Go to Definition, Find All
References, diagnostics with quick fixes, refactoring, formatting and auto-closing
tags.

It reads your PHP as well as your templates, so it knows which class renders a
template and what `$Foo` means inside a given `<% loop %>`.  The first time
you open a project, it asks whether to index it, and keeps itself up to date from
then on.

![Typing a loop: completion offers the page's articles, and closing tags appear by themselves](docs/images/completion.gif)

---

## Features

### Knows what your templates can use

- **Finds the class behind a template** from its path
  (`templates/App/Model/Person.ss`), from page types and their controllers, and
  from `renderWith()` and similar calls in your PHP.
- **Includes inherit their callers.**  `Includes/PersonBox.ss` offers whatever
  is in scope where it is included, plus the arguments passed to it.
- **Follows scope** through `<% loop %>`, `<% with %>`, `$Up`, `$Top` and chains
  such as `$Posts.First.Writer.Name`.
- **Sees dynamic members**: `$db`, `$has_one`, `$has_many`, `$many_many`,
  `$casting`, getters, traits, extensions applied in PHP or YAML, and
  `@property` / `@method` annotations.

When something can't be worked out, say so in a template comment:

```html
<%--
  @used-by app/src/Model/Person.php, app/src/Model/Staff.php
  @var string $Heading  Shown above the photo
  @var DataList<App\Model\Person> $Colleagues
--%>
```

- **`@used-by`** names the PHP that renders the template, relative to the template
  or the workspace.  It replaces automatic detection.  The older
  `<%-- used-by: ... --%>` on line 1 still works.
- **`@var`** declares a variable and adds to whatever was detected.  The type and
  description are optional.  Project classes don't need their namespace.  In an
  include, it also documents the arguments for callers.

### Completion

- `$` and `.`: the members available at that point, with their types.
- `<% include `: template names, then the arguments that template uses and you
  have not passed yet.
- `<% `: keywords, with the closer for the current block first.
- `<%t `: translation keys, with their text.
- HTML and CSS come from the same language services VS Code uses.  `<script>`
  uses VS Code's own JavaScript support, including hover and parameter hints.

### Parameter hints

![Parameter hints for $Published.Format(), with the PHP documentation](docs/images/parameter-hints.png)

Typing `(` or `,` in `$Image.Fill(300, 200)` shows the PHP method's parameters
and highlights the current one, including inside nested calls and attributes.

### Inline types

![A template with the type shown after each loop, with and if](docs/images/inline-types.png)

`<% loop $Posts %>` reads as `<% loop $Posts: Post %>`, and conditions show types
too: `<% if $Author: Person %>`.  `Cmd/Ctrl+Click` a type to open its class.
Nothing is shown when a type is unknown.  Choose where they appear with
`silverstripe.inlayHints.*`.

A method needs no return type for this: `return Post::get()->filter(...)` is read as
a list of `Post`.  Types worked out this way are used for hints, completion, hover
and navigation, but never for a warning.

### Data from `customise()`

```php
return $this->customise(['Posts' => Post::get()])->renderWith('App/Archive');
```

`App/Archive.ss` then offers `$Posts` and knows it holds `Post`.  Go to Definition opens
the key in PHP.  This also covers `renderWith($template, $data)`, arrays built up in a
variable or a helper method, `ArrayData`, and what a controller's actions return.  When
several places give the same name with different types, it shows as `mixed`.

### Links between PHP and templates

![A PHP class with "Used in 2 templates" above its fields](docs/images/php-links.png)

Above each template: **Rendered by PersonController** and **Included in 4
templates**.  Above PHP classes, fields and methods: **Used in 3 templates**.
Turn either off with `silverstripe.codeLens.*`.

![Going from a template to the renderWith() call that names it, and back](docs/images/go-to-template.gif)

**Go to Template or PHP Class** takes you from a template to the PHP that renders it,
and back: `Alt+O`, or `Ctrl+Option+O` on a Mac.  From an include, it goes to the
templates that include it.  When there are several, you choose.

**Find All References** works on variables, includes, and PHP members, and lists
every template that uses them.

### Template names in PHP

In `renderWith('App/Card')`, `new SSViewer(...)`, `setTemplate()` and similar calls,
template names are completed, and `Cmd/Ctrl+Click` opens the template.  A name that
matches no template is [reported](#missing-templates-ss_w007).

### Template map

![The SilverStripe Templates view, with classes, includes and a template that may be unused](docs/images/template-map.png)

**SilverStripe Templates** in the Explorer shows each class, the templates it
renders, and what those include.  It also lists templates that nothing seems to
use.  Names built while the site runs can't be seen, so check before deleting one.

### Outline

Blocks and includes appear in the Outline and breadcrumbs, and **Go to Symbol in
Workspace** finds templates by name.

### Extract to include

![Extracting part of a loop to a new include, with $Up.Title passed as an argument](docs/images/extract-include.gif)

Select some markup and choose **Extract to include** from the lightbulb.  You give it a
name, and the selection moves to a new file with an `<% include %>` in its place.

An include keeps the current item, but `$Up`, `$Top` and arguments given to the
template around it don't reach inside.  Those are passed as arguments for you:

```html
<!-- Before -->
<% loop $Posts %><p>$Heading by $Up.Name</p><% end_loop %>
<!-- After -->
<% loop $Posts %><% include PostLine UpName=$Up.Name %><% end_loop %>
```

Where the file goes, how it is named, what is passed and more are all
[configurable](#new-includes), for you or for the whole project.

### Surround with

![Wrapping a paragraph in an if block and typing its condition](docs/images/surround-with.gif)

Select some markup and choose **Surround with `<% if %>`**, `loop`, `with` or `cached`
from the lightbulb.  The condition is selected, ready to type over.  It works on
whole lines, part of a line, and inside attributes, and is only offered when the
selection doesn't cut a tag or block in half.

### Translations

For `<%t App\Page.GREETING "Hello" %>`: completion, the text in each language on
hover, and Go to Definition into `lang/*.yml`.

### Go to Definition and hover

`F12` or `Cmd/Ctrl+Click` on a variable, any part of a chain, an include or
`$Layout`.  Hover shows where a member comes from and its type.

### Highlighting

Every part of a tag is highlighted: operators and `not`, include arguments, and
nested method arguments.  This also works inside HTML attributes, `<script>` and
`<style>`.

### Formatting

![Formatting a messy template, including its script](docs/images/format.gif)

**Format Document** indents HTML and SilverStripe blocks together, and formats
the JavaScript and CSS in `<script>` and `<style>` around the directives in them.
It leaves `<pre>`, `<textarea>` and JavaScript template literals as you wrote
them, and formatting twice gives the same result as formatting once.

For an `.html` file, run **SilverStripe: Format as SilverStripe/HTML Template**
from the Command Palette.

### Folding

Blocks, HTML elements, comments and the code in `<script>` and `<style>` can be
collapsed.  Closing tags stay visible, and each branch of an `if` collapses on
its own.

### Auto-close tags

`>` closes HTML tags and `%>` closes SilverStripe blocks, unless the template
already has the closer.

Changing the name in an opening tag changes its closing tag too, and the other way
around.  Turn this off with `silverstripe.autoRename.htmlTags`.

### Diagnostics and quick fixes

![$Titel is reported as unknown, and a quick fix changes it to $Title](docs/images/quick-fix.gif)

| Code      | Name                 | Default | Description |
| --------- | -------------------- | ------- | ----------- |
| `SS_E001` | `unclosedBlocks`     | Error   | A block is never closed, or an `<% end_* %>` has no matching opener. |
| `SS_W001` | `missingDollar`      | Warning | A variable in a block tag is missing its `$`, e.g. `<% if Foo %>`. |
| `SS_W002` | `unresolvedIncludes` | Warning | An included template does not exist in the project or its installed modules. |
| `SS_W003` | `backslashes`        | Warning | A single backslash that SilverStripe will remove, e.g. `\d` in a script's regex. |
| `SS_W004` | `riskyOutput`        | Warning | A text field printed without the right escaping: `$Title.RAW`, or `$Title` in a `<script>` without `.JS`. |
| `SS_W005` | `missingTranslations` | Warning | `<%t Some.KEY %>` with no default text and no entry in a language file. |
| `SS_W006` | `unusedArguments`    | Warning | An include is passed something it never uses, such as `Titel=$Title`. |
| `SS_W007` | `missingTemplates`   | Warning | PHP renders a template that does not exist, such as `renderWith('App/Crad')`. |
| `SS_H001` | `htmlComments`       | Hint    | An HTML comment is used where a template comment (`<%-- --%>`), which visitors can't see, may fit. |
| `SS_H002` | `unknownVariables`   | Hint    | A name the class does not have, such as `$Titel`, with the closest match. |

Blocks are matched by nesting, as SilverStripe does it.  Indentation never causes
an error; it only helps decide which tag to point at when one really is missing.
As in SilverStripe, only `<%-- --%>` disables a tag.  Tags inside HTML comments,
`<script>` and `<style>` still run, so they are still checked.

#### Changing the levels

Each diagnostic can be `off`, `hint`, `information`, `warning` or `error`.  Set
`silverstripe.diagnostics.<name>` in VS Code, or share the levels with everyone
on the project in [`ssconfig.json`](#sharing-settings-with-a-project).

#### Backslashes (`SS_W003`)

SilverStripe 5 and 6 remove single backslashes from template text.  `/\d+/` in a
`<script>` reaches the browser as `/d+/`, and `'it\'s'` as the syntax error
`'it's'`.  Write `\\d` to output `\d`.  A backslash at the end of a line is worse:
SilverStripe drops the rest of the template or fails to render it.

The rule checks scripts, styles and HTML attributes, and line endings anywhere.

#### Unknown variables (`SS_H002`)

SilverStripe prints nothing for a name it can't find, so typos are easy to miss.
This only reports a name when everything it could come from is known.  It stays
quiet when:

- the class, or any parent, trait or extension of it, isn't known
- its type was worked out from code rather than declared
- one of them has `__get` or `__call`, or calls `customise($data)`
- a subclass has the name, or your PHP passes it to a template
- the template is rendered for another object, as in `$form->setTemplate()`

For anything else that is set at runtime, declare it with `@var`.

#### Unused arguments (`SS_W006`)

SilverStripe ignores an argument the include doesn't read.  Any mention of the name
in the include counts as a use, and so does declaring it with `@var`.  Arguments
don't reach includes nested inside it, so using it there doesn't count.  When
several themes have the include, none of them may use it.

#### Missing templates (`SS_W007`)

This checks PHP files.  `renderWith()` needs the whole path below `templates/`, so an
include is `'Includes/Card'`, and a layout needs its page: `['HomePage', 'Page']`.
It stays quiet when:

- any part of the name is worked out at runtime
- the call has a list, and at least one of its templates exists
- the call is `setTemplate()`, which other libraries have as well

To ignore one, put `// <%-- silverstripe-ignore next-line --%>` above it.

#### Quick Fixes

| Fix                                                       | Triggered by               |
| --------------------------------------------------------- | -------------------------- |
| **Add `$` prefix** *(preferred)*                          | `SS_W001`                  |
| **Add `$` prefix: all instances in file**                 | `SS_W001` (two or more)    |
| **Create** the missing include *(preferred)*              | `SS_W002`                  |
| **Escape backslashes: this instance** *(preferred)*       | `SS_W003`                  |
| **Escape backslashes: all instances in file**             | `SS_W003` (two or more)    |
| **Remove `.RAW`** or **Escape with `.JS`** *(preferred)*  | `SS_W004`                  |
| **Remove** the argument                                   | `SS_W006`                  |
| **Change to** the closest name *(preferred)*              | `SS_W006`, `SS_H002`       |
| **Declare with `@var`**                                   | `SS_H002`                  |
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

---

## Installation

1. Install **SilverStripe Language Tools** from the VS Code Marketplace, **or**
2. Download the `.vsix` package and run:
   ```
   code --install-extension silverstripe-language-tools-*.vsix
   ```

---

## Commands

| Command ID                    | Title                                              | Description                                                                 |
| ----------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------- |
| `silverstripe.forceFormat`    | SilverStripe: Format as SilverStripe/HTML Template | One-shot format of the active `.html` file using the SilverStripe pipeline. |
| `silverstripe.reindexProject` | SilverStripe: Re-index SilverStripe Project        | Rebuilds the index from scratch, with progress in the status bar. Rarely needed, since it updates itself. |
| `silverstripe.extractInclude` | SilverStripe: Extract to Include                   | Moves the selection into a new include.                                     |
| `silverstripe.surroundWith`   | SilverStripe: Surround With...                     | Lists the blocks that can go around the selection.                          |
| `silverstripe.goToRelated`    | SilverStripe: Go to Template or PHP Class          | Goes from a template to its PHP, and back.                                  |
| `silverstripe.refreshTemplateMap` | SilverStripe: Refresh Template Map             | Reloads the template map.  It also updates itself.                          |
| `silverstripe.whatsNew`       | SilverStripe: What's New                           | Opens the page that is shown after an update.                               |

---

## Extension Settings

### Sharing settings with a project

An `ssconfig.json` at the project's root sets the diagnostic levels, formatting
and how includes are created for everyone who works on it.  The names are the same as in VS Code,
without `silverstripe.`:

```jsonc
{
  // Comments are fine: the file is read as JSON5.
  "diagnostics": {
    "unresolvedIncludes": "error",
    "htmlComments": "off"
  },
  "format": {
    "indentSize": 2,
    "wrapAttributes": "force-aligned"
  },
  "extractInclude": {
    "directories": ["themes/main/templates/Includes", "${templateRoot}/Components"],
    "naming": "PascalCase"
  }
}
```

It takes precedence over VS Code's settings without changing them, and anything
it leaves out comes from them.  A template uses the nearest `ssconfig.json` (or
`ssconfig.json5`) above it in the workspace.  The other settings are personal, so
they can only be set in VS Code.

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

### New includes

These apply to **Extract to include**.  `directories`, `header`,
`documentArguments` and `openAfter` also apply to the quick fix that creates a
missing include.  All of them can be set in `ssconfig.json`.

| Setting | Type | Default | Description |
| ------- | ---- | ------- | ----------- |
| `silverstripe.extractInclude.enabled` | `boolean` | `true` | Offer **Extract to include**. |
| `silverstripe.extractInclude.directories` | `string[]` | `["${templateRoot}/${namespace}/Includes"]` | Folders for new includes.  See below. |
| `silverstripe.extractInclude.askForDirectory` | `string` | `"whenSeveral"` | `whenSeveral` asks when more than one folder is configured.  `always` also offers every folder that already holds includes.  `never` uses the first. |
| `silverstripe.extractInclude.naming` | `string` | `"asTyped"` | `asTyped`, `PascalCase`, `camelCase` or `snake_case`. |
| `silverstripe.extractInclude.namePattern` | `string` | `"${name}"` | Text to put around the name, e.g. `${name}Partial`. |
| `silverstripe.extractInclude.nameSeparator` | `string` | `"/"` | `/` or `\\`, for `App/Card` or `App\Card`. |
| `silverstripe.extractInclude.passArguments` | `string` | `"needed"` | `needed` passes what the include can't read itself.  `all` passes every variable it uses. |
| `silverstripe.extractInclude.documentArguments` | `boolean` | `false` | List the arguments at the top of the file with `@var`. |
| `silverstripe.extractInclude.header` | `string` | `""` | Text for the top of every new include. |
| `silverstripe.extractInclude.openAfter` | `string` | `"beside"` | `beside`, `active` or `no`. |

Relative folders start at the workspace folder.  Placeholders, for a template at
`app/templates/App/Model/Person.ss`:

| Placeholder | Value |
| ----------- | ----- |
| `${templateRoot}` | `app/templates` |
| `${namespace}` | `App/Model` |
| `${currentDir}` | `app/templates/App/Model` |
| `${workspaceFolder}` | The workspace folder |

SilverStripe itself only finds includes below a `templates` folder, either directly
in a folder or in its `Includes` folder.  You are told if a folder can't work.

### Inline types and links

| Setting | Type | Default | Description |
| ------- | ---- | ------- | ----------- |
| `silverstripe.inlayHints.loops` | `boolean` | `true` | Types in `<% loop %>` and `<% with %>`. |
| `silverstripe.inlayHints.conditions` | `boolean` | `true` | Types in `<% if %>` and `<% else_if %>`. |
| `silverstripe.inlayHints.variables` | `boolean` | `false` | Types after printed variables, such as `$Title`. |
| `silverstripe.codeLens.templates` | `boolean` | `true` | Links above templates. |
| `silverstripe.codeLens.php` | `boolean` | `true` | Links above PHP classes and members. |

### Auto-close Tags

| Setting                                   | Type     | Default     | Allowed values                   | Description                                                                              |
| ----------------------------------------- | -------- | ----------- | -------------------------------- | ---------------------------------------------------------------------------------------- |
| `silverstripe.autoClose.htmlTags`         | `string` | `"inherit"` | `enabled`, `disabled`, `inherit` | Auto-close HTML tags on `>`.  `inherit` delegates to VS Code's `html.autoClosingTags`.   |
| `silverstripe.autoClose.silverstripeTags` | `string` | `"inherit"` | `enabled`, `disabled`, `inherit` | Auto-close SS block tags on `%>`.  `inherit` delegates to the resolved `htmlTags` value. |

### Tag renaming

| Setting | Type | Default | Description |
| ------- | ---- | ------- | ----------- |
| `silverstripe.autoRename.htmlTags` | `boolean` | `true` | Change HTML opening and closing tags together.  Uses VS Code's `editor.linkedEditing`, which the extension turns on for templates. |

### Diagnostics

| Setting | Default |
| ------- | ------- |
| `silverstripe.diagnostics.unclosedBlocks` | `"error"` |
| `silverstripe.diagnostics.missingDollar` | `"warning"` |
| `silverstripe.diagnostics.unresolvedIncludes` | `"warning"` |
| `silverstripe.diagnostics.backslashes` | `"warning"` |
| `silverstripe.diagnostics.riskyOutput` | `"warning"` |
| `silverstripe.diagnostics.missingTranslations` | `"warning"` |
| `silverstripe.diagnostics.unusedArguments` | `"warning"` |
| `silverstripe.diagnostics.missingTemplates` | `"warning"` |
| `silverstripe.diagnostics.htmlComments` | `"hint"` |
| `silverstripe.diagnostics.unknownVariables` | `"hint"` |

Allowed values are `off`, `hint`, `information`, `warning` and `error`.

### PHP Indexer

| Setting                             | Type       | Default                                               | Description                                                                                       |
| ----------------------------------- | ---------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `silverstripe.index.enabled`        | `boolean \| null` | `null`                                         | Index PHP classes.  `null` asks once per project.  Templates are always indexed.                  |
| `silverstripe.index.includeVendor`  | `boolean`  | `false`                                               | Index all of `vendor/` up front.  Rarely needed: classes you use are loaded from there on demand. |
| `silverstripe.index.exclude`        | `string[]` | `["**/node_modules/**", "**/cache/**", "**/.git/**"]` | Glob patterns to skip.                                                                            |
| `silverstripe.index.includeFolders` | `string[]` | `[]`                                                  | When not empty, only PHP in these workspace-relative folders is indexed.                          |
| `silverstripe.index.locale`         | `string`   | `"en"`                                                | Language to show for translations.  Installed packages only have this one and English indexed.    |

### What's New

| Setting | Type | Default | Description |
| ------- | ---- | ------- | ----------- |
| `silverstripe.whatsNew.showAfterUpdates` | `boolean` | `true` | Open **What's New** after an update that adds something. |

### LSP tracing

| Setting                     | Type     | Default | Description                                                                                                               |
| --------------------------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `silverstripe.trace.server` | `string` | `"off"` | `"off"` / `"messages"` / `"verbose"` — controls how much of the LSP JSON-RPC traffic is mirrored into the output channel. |

---

## Known limitations

1. **Some links only exist at runtime.**  Template names built from variables,
   members added through `__get`, and `customise()` data that a method is given as
   a parameter can't be found.  Use `@used-by` and `@var`, or add `@property` / `@method` to the class.
2. **Not every type can be worked out.**  A method with no return type or `@return`
   gets one only if each of its `return`s is understood.  Constants, `match` and
   the fields of an `ArrayData` are not.
3. **`jsconfig.json` does not apply inside `<script>`.**  Scripts know their own
   variables and the browser's APIs, but not the rest of your project.
4. **`.html` files stay with VS Code's HTML support**, apart from the format
   command.

---

## Developing

The extension is a thin VS Code client (`src/client/`) that starts a language
server (`src/server/`).  They share only `src/shared/`.  The server never uses
the VS Code API, so nearly everything can be tested without an editor.

```
src/server/
  server.ts               every LSP request, connected to its feature
  context.ts              connection, open documents, settings, project
  util/ssTags.ts          finds tags and pairs blocks; used by most features
  features/
    indexer/              PHP and template indexes, kept current by project.ts
    template/             "what is $Foo here?"
    silverstripe/         completion, hover, references, inline types, links, outline
    refactor/             creating includes
    embedded/             HTML, CSS and JS inside templates
    diagnostics/          one file per rule in rules/
    formatter/            js-beautify plus the SilverStripe passes
    autoClose/
```

Needs Node.js 20 or later.  Press **F5** to try your changes in a second VS Code
window.  Logs are in **Output → SilverStripe Language Tools**.

| Command                    | Effect                                                    |
| -------------------------- | --------------------------------------------------------- |
| `npm run compile`          | Type-check and build.                                     |
| `npm run watch`            | Rebuild and type-check as you edit.                       |
| `npm run lint`             | Lint with oxlint.                                         |
| `npm run test:server`      | Fast unit tests, including a small fixture site.          |
| `npm run test:integration` | Drives the built server over LSP.  Run `compile` first.   |
| `npm run test:client`      | Runs the extension in a real VS Code.  Run `compile` first. |
| `npm test`                 | All three.                                                |
| `npm run package:vsix`     | Build an installable `.vsix`.                             |

**To add a diagnostic**, create a rule in
`src/server/features/diagnostics/rules/`, add it to `rules/index.ts`, and test it
in `test/server/diagnostics/`.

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