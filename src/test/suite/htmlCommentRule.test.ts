/**
 * htmlCommentRule.test.ts
 *
 * Unit tests for the SS_H001 HTML-comment hint rule's pure function:
 *   - detectHtmlComments()  — identifies <!-- … --> comments in SS templates
 *
 * All tests are pure (no VS Code runtime required).
 */

import * as assert from 'assert';
import {
  detectHtmlComments,
} from '../../providers/rules/htmlCommentRule';
import { buildIgnoreMapFromSource } from '../../providers/diagnosticsProvider';

// ─── detectHtmlComments ───────────────────────────────────────────────────────

describe('htmlCommentRule - detectHtmlComments()', () => {
  it('returns empty for a document with no comments', () => {
    assert.deepStrictEqual(detectHtmlComments('<h1>$Title</h1>'), []);
  });

  it('returns empty for a document with only SS template comments', () => {
    const src = '<%-- This is a template comment --%>\n<h1>$Title</h1>';
    assert.deepStrictEqual(detectHtmlComments(src), []);
  });

  it('detects a simple single-line HTML comment', () => {
    const src = '<!-- hello -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].content, ' hello ');
  });

  it('reports offset 0 for a comment at the start of the source', () => {
    const src = '<!-- hello -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues[0].offset, 0);
  });

  it('reports the correct offset when comment is not at position 0', () => {
    const src = '<p>Hello</p><!-- comment -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(src.slice(issues[0].offset, issues[0].offset + issues[0].length), '<!-- comment -->');
  });

  it('reports the correct length including delimiters', () => {
    const src = '<!-- hello -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues[0].length, '<!-- hello -->'.length);
  });

  it('reports line 0 for a comment on the first line', () => {
    const src = '<!-- hello -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues[0].line, 0);
  });

  it('reports the correct line for a comment on a later line', () => {
    const src = '<h1>Title</h1>\n<p>Body</p>\n<!-- a comment -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].line, 2);
  });

  it('detects multiple HTML comments in one document', () => {
    const src = '<!-- first --><p>Hello</p><!-- second -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 2);
    assert.strictEqual(issues[0].content, ' first ');
    assert.strictEqual(issues[1].content, ' second ');
  });

  it('detects a multiline HTML comment', () => {
    const src = '<!--\n  multiline\n  comment\n-->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].content, '\n  multiline\n  comment\n');
  });

  it('reports line 0 for a multiline comment that starts on line 0', () => {
    const src = '<!--\n  multiline\n-->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues[0].line, 0);
  });

  it('does not flag SS template comments (<%-- … --%>)', () => {
    const src = '<%-- This should NOT be flagged --%>';
    assert.deepStrictEqual(detectHtmlComments(src), []);
  });

  it('does not flag <!-- --> inside a SS template comment', () => {
    // A template comment wrapping an HTML comment — still a template comment.
    const src = '<%-- <!-- do not flag --> --%>';
    assert.deepStrictEqual(detectHtmlComments(src), []);
  });

  it('flags a real HTML comment adjacent to a SS template comment', () => {
    const src = '<%-- ok --%><!-- flagged -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].content, ' flagged ');
  });

  it('suppresses a finding when the line is covered by a next-line directive', () => {
    const src = [
      '<%-- silverstripe-ignore next-line --%>',
      '<!-- this should be suppressed -->',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    assert.deepStrictEqual(detectHtmlComments(src, map), []);
  });

  it('suppresses all findings when fileIgnore is set', () => {
    const src = '<%-- silverstripe-ignore file --%>\n<!-- this is ignored -->';
    const map = buildIgnoreMapFromSource(src);
    assert.deepStrictEqual(detectHtmlComments(src, map), []);
  });

  it('suppresses findings inside a disable/enable block', () => {
    const src = [
      '<%-- silverstripe-ignore disable --%>',
      '<!-- suppressed -->',
      '<%-- silverstripe-ignore enable --%>',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    assert.deepStrictEqual(detectHtmlComments(src, map), []);
  });

  it('only reports unsuppressed comments when some are suppressed', () => {
    const src = [
      '<!-- not suppressed -->',
      '<%-- silverstripe-ignore next-line --%>',
      '<!-- suppressed -->',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    const issues = detectHtmlComments(src, map);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].content, ' not suppressed ');
  });

  it('returns empty when called with no ignoreMap argument (no suppressions needed)', () => {
    // detectHtmlComments defaults to an empty ignore map when none is provided.
    const src = '<p>hello</p>';
    assert.deepStrictEqual(detectHtmlComments(src), []);
  });

  it('still detects a comment when no ignoreMap is provided', () => {
    const src = '<!-- hello -->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
  });

  it('handles an empty comment <!-- -->', () => {
    const src = '<!---->';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].content, '');
  });

  it('does not detect unclosed <!-- sequences', () => {
    // Without a closing `-->`, no match should occur.
    const src = '<!-- unclosed comment';
    assert.deepStrictEqual(detectHtmlComments(src), []);
  });

  it('captures the entire comment including whitespace', () => {
    const src = '  <!-- spaced -->  ';
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(src.slice(issues[0].offset, issues[0].offset + issues[0].length), '<!-- spaced -->');
  });

  it('mixed SS + HTML: only HTML comments are reported', () => {
    const src = [
      '<%-- ss comment --%>',
      '<h1>$Title</h1>',
      '<!-- html comment -->',
      '<p>$Content</p>',
    ].join('\n');
    const issues = detectHtmlComments(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].content, ' html comment ');
    assert.strictEqual(issues[0].line, 2);
  });
});
