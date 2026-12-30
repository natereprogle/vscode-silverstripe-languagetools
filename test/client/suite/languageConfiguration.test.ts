/**
 * languageConfiguration.test.ts
 *
 * Validate that `language-configuration.json` parses and contains the
 * essential SilverStripe block-tag patterns.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

describe('language-configuration.json', () => {
  let configRaw: string;
  let config: Record<string, unknown>;

  before(() => {
    const configPath = path.join(
      __dirname,
      '..',
      '..',
      '..',
      '..',
      'language-configuration.json'
    );
    configRaw = fs.readFileSync(configPath, 'utf-8');
    config = JSON.parse(stripJsonComments(configRaw)) as Record<string, unknown>;
  });

  it('is valid JSON', () => {
    assert.ok(config);
  });

  it('declares block-comment delimiters as SS template comments', () => {
    const comments = config.comments as { blockComment?: [string, string] } | undefined;
    assert.ok(comments, 'expected a `comments` section');
    assert.deepStrictEqual(comments.blockComment, ['<%--', '--%>']);
  });

  it('has no folding markers, which VS Code prints as minimap headings', () => {
    assert.strictEqual(config.folding, undefined);
  });

  it('contains indent rules', () => {
    assert.ok(config.indentationRules, 'expected `indentationRules`');
  });
});

/**
 * Strip `//` and `/* ... *\/` comments from JSON.  VS Code accepts JSON5-ish
 * language-config files, but `JSON.parse` does not.
 *
 * @param {string} input - JSON with comments.
 * @returns {string} The same JSON without them.
 */
function stripJsonComments(input: string): string {
  return input
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:"])\/\/.*$/gm, '$1');
}
