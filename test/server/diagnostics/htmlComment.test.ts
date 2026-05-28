/**
 * htmlComment.test.ts — pure-logic tests for SS_H001.
 */

import * as assert from 'assert';
import {
  detectHtmlComments,
  CODE_HTML_COMMENT,
} from '../../../src/server/features/diagnostics/rules/htmlCommentRule';

describe('htmlCommentRule.detectHtmlComments()', () => {
  it('returns empty when no HTML comments are present', () => {
    assert.deepStrictEqual(detectHtmlComments('<p>Hi</p>'), []);
  });

  it('flags a single HTML comment', () => {
    const issues = detectHtmlComments('<!-- todo -->');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].content, ' todo ');
  });

  it('does not flag SS template comments', () => {
    assert.deepStrictEqual(detectHtmlComments('<%-- todo --%>'), []);
  });

  it('CODE_HTML_COMMENT is SS_H001', () => {
    assert.strictEqual(CODE_HTML_COMMENT, 'SS_H001');
  });
});
