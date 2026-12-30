/**
 * unresolvedInclude.test.ts — SS_W002.
 */

import * as assert from 'assert';

import { buildIgnoreMapFromSource } from '../../../src/server/features/diagnostics/rules/ignoreDirectives';
import { detectUnresolvedIncludes } from '../../../src/server/features/diagnostics/rules/unresolvedIncludeRule';

describe('detectUnresolvedIncludes()', () => {
  it('reports the name and position of a missing include', () => {
    // The callback says whether an include exists.
    const [issue, ...rest] = detectUnresolvedIncludes('<p/>\n<% include NoSuch A=1 %>', () => false);
    assert.deepStrictEqual(issue, { templateName: 'NoSuch', line: 1, offset: 16 });
    assert.deepStrictEqual(rest, []);
  });

  it('accepts includes that exist', () => {
    assert.deepStrictEqual(detectUnresolvedIncludes('<% include Foo %>', (n) => n === 'Foo'), []);
  });

  it('skips comments and ignored lines', () => {
    const source =
      '<%-- <% include A %> --%>\n<%-- silverstripe-ignore next-line --%>\n<% include B %>';
    const ignore = buildIgnoreMapFromSource(source);
    assert.deepStrictEqual(detectUnresolvedIncludes(source, () => false, ignore), []);
  });
});
