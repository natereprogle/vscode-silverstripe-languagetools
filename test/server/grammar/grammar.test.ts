/**
 * grammar.test.ts
 *
 * Tokenises templates with the same engine VS Code uses.  VS Code's HTML, CSS
 * and JS grammars are not published as packages, so small stand-ins supply
 * just the scopes our injections have to work inside.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { loadWASM, OnigScanner, OnigString } from 'vscode-oniguruma';
import { INITIAL, Registry, parseRawGrammar, type IGrammar } from 'vscode-textmate';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const HTML = {
  scopeName: 'text.html.basic',
  patterns: [
    { begin: '<!--', end: '-->', name: 'comment.block.html' },
    {
      begin: '<script>',
      end: '</script>',
      contentName: 'source.js',
      patterns: [{ match: '\\$\\w+', name: 'variable.js' }],
    },
    {
      begin: '<\\w+',
      end: '>',
      name: 'meta.tag.html',
      patterns: [{ begin: '"', end: '"', name: 'string.quoted.double.html' }],
    },
  ],
};

let grammar: IGrammar;

/** `[text, most specific scope]` for each token, without the common suffix. */
function tokens(line: string): [string, string][] {
  return grammar
    .tokenizeLine(line, INITIAL)
    .tokens.map((t): [string, string] => [
      line.slice(t.startIndex, t.endIndex).trim(),
      t.scopes[t.scopes.length - 1].replace(/\.silverstripe$/, ''),
    ])
    .filter(([text]) => text !== '');
}

function assertScopes(line: string, expected: Record<string, string>): void {
  const actual = tokens(line);
  for (const [text, scope] of Object.entries(expected)) {
    assert.strictEqual(
      actual.find(([t]) => t === text)?.[1],
      scope,
      `${text} in ${line}\n${JSON.stringify(actual)}`
    );
  }
}

describe('TextMate grammar', () => {
  before(async () => {
    const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
    await loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
    const file = path.join(ROOT, 'syntaxes', 'silverstripe.tmLanguage.json');
    const registry = new Registry({
      onigLib: Promise.resolve({
        createOnigScanner: (patterns: string[]) => new OnigScanner(patterns),
        createOnigString: (s: string) => new OnigString(s),
      }),
      loadGrammar: async (scope: string) =>
        scope === 'text.html.silverstripe'
          ? parseRawGrammar(fs.readFileSync(file, 'utf-8'), file)
          : scope === 'text.html.basic'
            ? parseRawGrammar(JSON.stringify(HTML), 'html.json')
            : null,
    });
    grammar = (await registry.loadGrammar('text.html.silverstripe'))!;
  });

  it('separates `not` from the variable it negates', () => {
    assertScopes('<% if not $Variable %>', {
      if: 'keyword.control',
      not: 'keyword.operator.logical',
      $: 'punctuation.definition.variable',
      Variable: 'variable.other.readwrite',
      '%>': 'punctuation.definition.tag.end',
    });
  });

  it('scopes every part of a condition', () => {
    assertScopes('<% if $A.Count >= 3 && $B == "x" || C != null %>', {
      A: 'variable.other.readwrite',
      Count: 'variable.other.property',
      '>=': 'keyword.operator.comparison',
      '3': 'constant.numeric',
      '&&': 'keyword.operator.logical',
      x: 'string.quoted.double',
      C: 'variable.other.readwrite',
      null: 'constant.language',
    });
  });

  it('scopes include arguments of every kind', () => {
    assertScopes(
      '<% include App/Card Title=$Page.Name, Size="big", Count=3, Img=$Image.Fill(300, 200) %>',
      {
        include: 'keyword.control.include',
        'App/Card': 'entity.name.type.template',
        Title: 'variable.parameter',
        Page: 'variable.other.readwrite',
        Name: 'variable.other.property',
        big: 'string.quoted.double',
        Count: 'variable.parameter',
        Fill: 'entity.name.function',
        '200': 'constant.numeric',
      }
    );
  });

  it('scopes chained calls with nested arguments', () => {
    assertScopes('$Image.Fill($Width, "a (b)").Link($Up.ID) text', {
      Image: 'variable.other.readwrite',
      Fill: 'entity.name.function',
      Width: 'variable.other.readwrite',
      'a (b)': 'string.quoted.double',
      Link: 'entity.name.function',
      Up: 'variable.language',
      ID: 'variable.other.property',
      text: 'text.html',
    });
  });

  it('leaves the full stop after a variable alone', () => {
    assert.deepStrictEqual(tokens('Hi $Name. Bye').pop(), ['. Bye', 'text.html']);
  });

  it('handles braces, translations and custom blocks', () => {
    assertScopes('{$Title}s', {
      '{': 'punctuation.section.interpolation.begin',
      Title: 'variable.other.readwrite',
      s: 'text.html',
    });
    assertScopes('<%t App.HELLO "Hi {name}" name=$Name %>', {
      t: 'keyword.control.translate',
      'App.HELLO': 'entity.name.type.translation',
      name: 'variable.parameter',
    });
    assertScopes('<% accordion $Items %>', {
      accordion: 'keyword.control',
      Items: 'variable.other.readwrite',
    });
    assertScopes('<% end_accordion %>', { end_accordion: 'keyword.control' });
  });

  it('highlights inside HTML attributes', () => {
    assertScopes('<a class="x <% if $A > 1 %>on<% end_if %>" href="$Link.URL">', {
      if: 'keyword.control',
      A: 'variable.other.readwrite',
      on: 'string.quoted.double.html',
      end_if: 'keyword.control',
      URL: 'variable.other.property',
    });
  });

  it('highlights tags but not `$name` inside scripts', () => {
    assertScopes('<script>$el; <% if $B %>x<% end_if %></script>', {
      $el: 'variable.js',
      if: 'keyword.control',
      B: 'variable.other.readwrite',
    });
  });

  it('highlights annotations in comments', () => {
    assertScopes('<%-- @used-by app/src/Page.php --%>', {
      '@used-by': 'keyword.other.directive',
      'app/src/Page.php': 'string.unquoted.path',
    });
    assertScopes('<%-- @var DataList<App\\Person> $Staff The team --%>', {
      '@var': 'keyword.other.directive',
      'DataList<App\\Person>': 'entity.name.type.annotation',
      $Staff: 'variable.other.readwrite',
    });
    assertScopes('<%-- @var --%> $Title', { Title: 'variable.other.readwrite' });
  });

  it('leaves template comments alone', () => {
    assert.ok(tokens('<%-- <% if $A %> --%>').every(([, scope]) => /comment/.test(scope)));
  });
});
