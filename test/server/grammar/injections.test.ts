/**
 * injections.test.ts
 *
 * Pure JSON-shape tests for the TextMate grammar.  Confirms that SS
 * template tags get a syntax highlight inside `<script>` and `<style>`
 * blocks by checking that the relevant injections exist and point at
 * the right repository entries.
 *
 * We deliberately don't load the grammar into a real TextMate tokeniser
 * here — `vscode-textmate` would pull in a substantial dependency tree
 * for one structural check.  The runtime grammar resolution lives in
 * the VS Code extension host; this test is meant to catch a deletion or
 * typo in `syntaxes/silverstripe.tmLanguage.json`.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

const GRAMMAR_PATH = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'syntaxes',
  'silverstripe.tmLanguage.json'
);

interface GrammarPattern {
  include?: string;
  patterns?: GrammarPattern[];
}

interface Injection {
  patterns: GrammarPattern[];
}

interface Grammar {
  scopeName: string;
  injections: Record<string, Injection>;
  repository: Record<string, unknown>;
}

describe('silverstripe.tmLanguage.json injections', () => {
  let grammar: Grammar;

  before(() => {
    grammar = JSON.parse(fs.readFileSync(GRAMMAR_PATH, 'utf-8')) as Grammar;
  });

  it('declares an injection for SS tags inside <style> (source.css)', () => {
    const inj = grammar.injections['L:text.html.silverstripe source.css'];
    assert.ok(inj, 'missing "L:text.html.silverstripe source.css" injection');
    const includes = inj.patterns.map((p) => p.include);
    assert.ok(includes.includes('#ss-comment'), 'expected #ss-comment include for CSS');
    assert.ok(
      includes.includes('#ss-inline-block'),
      'expected #ss-inline-block include for CSS'
    );
  });

  it('declares an injection for SS tags inside <script> (source.js)', () => {
    const inj = grammar.injections['L:text.html.silverstripe source.js'];
    assert.ok(inj, 'missing "L:text.html.silverstripe source.js" injection');
    const includes = inj.patterns.map((p) => p.include);
    assert.ok(includes.includes('#ss-comment'), 'expected #ss-comment include for JS');
    assert.ok(
      includes.includes('#ss-inline-block'),
      'expected #ss-inline-block include for JS'
    );
  });

  it('every injected `#`-include resolves to an existing repository entry', () => {
    const repoKeys = new Set(Object.keys(grammar.repository));
    for (const [scope, injection] of Object.entries(grammar.injections)) {
      for (const pat of injection.patterns) {
        if (pat.include && pat.include.startsWith('#')) {
          const key = pat.include.slice(1);
          assert.ok(
            repoKeys.has(key),
            `injection "${scope}" references missing repository entry "${key}"`
          );
        }
      }
    }
  });
});
