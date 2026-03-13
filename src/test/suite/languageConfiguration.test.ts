import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

type RulePattern = string | { pattern: string; flags?: string };

interface OnEnterRule {
  beforeText: RulePattern;
  afterText?: RulePattern;
  action: {
    indent: 'none' | 'indent' | 'indentOutdent' | 'outdent';
  };
}

function getLanguageConfiguration(): {
  indentationRules: {
    increaseIndentPattern?: string;
    decreaseIndentPattern?: string;
    unIndentedLinePattern?: string;
  };
  onEnterRules: OnEnterRule[];
} {
  const filePath = path.resolve(__dirname, '../../../language-configuration.json');
  const source = fs.readFileSync(filePath, 'utf8');
  const result = ts.parseConfigFileTextToJson(filePath, source);
  if (result.error) {
    throw new Error(ts.flattenDiagnosticMessageText(result.error.messageText, '\n'));
  }

  return result.config as {
    indentationRules: {
      increaseIndentPattern?: string;
      decreaseIndentPattern?: string;
      unIndentedLinePattern?: string;
    };
    onEnterRules: OnEnterRule[];
  };
}

function toRegExp(pattern: RulePattern): RegExp {
  if (typeof pattern === 'string') {
    return new RegExp(pattern);
  }

  return new RegExp(pattern.pattern, pattern.flags);
}

describe('language configuration', () => {
  it('uses indentOutdent between matching html tags', () => {
    const config = getLanguageConfiguration();
    const rule = config.onEnterRules.find(
      (candidate) => candidate.action.indent === 'indentOutdent'
    );

    assert.ok(rule);
    assert.match('<p>', toRegExp(rule!.beforeText));
    assert.match('</p>', toRegExp(rule!.afterText!));
  });

  it('uses indentOutdent between SilverStripe block tags', () => {
    const config = getLanguageConfiguration();
    const rule = config.onEnterRules.find(
      (candidate) =>
        candidate.action.indent === 'indentOutdent' &&
        typeof candidate.beforeText === 'string' &&
        candidate.beforeText.includes('<%\\s*(if|with|loop|cached|uncached)')
    );

    assert.ok(rule);
    assert.match('<% if $Condition %>', toRegExp(rule!.beforeText));
    assert.match('<% end_if %>', toRegExp(rule!.afterText!));
  });

  it('keeps the current indentation after closing tags', () => {
    const config = getLanguageConfiguration();
    const rule = config.onEnterRules.find(
      (candidate) => candidate.action.indent === 'none'
    );

    assert.ok(rule);
    assert.match('    </p>', toRegExp(rule!.beforeText));
    assert.match('    <% end_if %>', toRegExp(rule!.beforeText));
  });

  it('treats whitespace-only lines as stable indentation', () => {
    const config = getLanguageConfiguration();

    assert.strictEqual(config.indentationRules.unIndentedLinePattern, '^\\s*$');
    assert.match('    ', new RegExp(config.indentationRules.unIndentedLinePattern));
  });

  it('does not increase indent for inline html that closes on the same line', () => {
    const config = getLanguageConfiguration();
    const increaseIndentPattern = config.indentationRules.increaseIndentPattern;
    assert.ok(increaseIndentPattern);
    const pattern = new RegExp(increaseIndentPattern);

    assert.doesNotMatch('<p>Hi there</p>', pattern);
  });

  it('still increases indent for unmatched html opening tags', () => {
    const config = getLanguageConfiguration();
    const increaseIndentPattern = config.indentationRules.increaseIndentPattern;
    assert.ok(increaseIndentPattern);
    const pattern = new RegExp(increaseIndentPattern);

    assert.match('    <body>', pattern);
    assert.match('<% if $Test %>', pattern);
  });
});
