/**
 * ssTags.test.ts — the tag scanner and block matcher.
 */

import * as assert from 'assert';

import { matchBlocks, scanTags } from '../../../src/server/util/ssTags';

/**
 * The tags that do not pair up.
 *
 * @param {string} source - Template source.
 * @returns {string[]} `unclosed` or `orphan` with the text of each tag.
 */
function problems(source: string): string[] {
  const { unclosed, orphans } = matchBlocks(source);
  /**
   * The source of a tag.
   *
   * @param {{ start: number; end: number }} t - The tag.
   * @returns {string} Its text.
   */
  const text = (t: { start: number; end: number }): string => source.slice(t.start, t.end);
  return [...unclosed.map((t) => `unclosed ${text(t)}`), ...orphans.map((t) => `orphan ${text(t)}`)];
}

describe('scanTags()', () => {
  it('splits keyword and arguments', () => {
    const [tag] = scanTags('x <% if $A > 1 %>');
    assert.strictEqual(tag.keyword, 'if');
    assert.strictEqual(tag.args, ' $A > 1 ');
    assert.strictEqual(tag.start, 2);
  });

  it('skips template comments, even unfinished ones', () => {
    assert.deepStrictEqual(scanTags('<%-- <% if $A %> --%>'), []);
    assert.deepStrictEqual(scanTags('<%-- <% if $A %>'), []);
  });
});

describe('matchBlocks()', () => {
  // Templates that SilverStripe accepts, however odd they look.
  const balanced: Record<string, string> = {
    'an inner block indented deeper than its closer':
      '<% if $A %>\n        <% if $B %>\nx\n    <% end_if %>\n<% end_if %>',
    'closers indented less than every opener':
      '    <% loop $A %>\n        <% if $B %>\n<% end_if %>\n<% end_loop %>',
    'mixed tabs and spaces': '\t<% if $A %>\n        <% if $B %>\n\t<% end_if %>\n  <% end_if %>',
    'an opener in the middle of a line': '<p>foo <% if $A %>\n<% if $B %>b<% end_if %>\n<% end_if %></p>',
    'tags inside a script attribute': '<script src="<% if $A %>a<% else %>b<% end_if %>"></script>',
    'a block that starts inside an HTML comment': '<!-- <% if $A %> -->\nx\n<% end_if %>',
    'a block wrapped around part of a script': '<script>a<% if $A %>b</script><script>c<% end_if %></script>',
    'cache tags closed by any cache closer': '<% cached $K %>x<% end_cacheblock %><% uncached %>y<% end_cached %>',
    'custom blocks': '<% accordion $Items %>x<% end_accordion %>',
    'percent signs in arguments': '<% if $A == "50%" %>x<% end_if %>',
  };
  for (const [name, source] of Object.entries(balanced)) {
    it(`accepts ${name}`, () => assert.deepStrictEqual(problems(source), []));
  }

  it('does not treat unknown tags as blocks unless they are closed', () => {
    assert.deepStrictEqual(problems('<% base_tag %><% include Foo %>'), []);
  });

  it('blames the inner tag when indentation shows its closer is missing', () => {
    const source = '<% if $A %>\n  <% if $B %>\n    x\n<% end_if %>';
    assert.deepStrictEqual(problems(source), ['unclosed <% if $B %>']);
  });

  it('blames the innermost of several nested tags', () => {
    const source =
      '<% loop $A %>\n  <% if $B %>\n    <% if $C %>\n      x\n  <% end_if %>\n<% end_loop %>';
    assert.deepStrictEqual(problems(source), ['unclosed <% if $C %>']);
  });

  it('reports an extra closer once', () => {
    assert.deepStrictEqual(problems('<% if $A %><% end_if %><% end_if %>'), ['orphan <% end_if %>']);
  });
});
