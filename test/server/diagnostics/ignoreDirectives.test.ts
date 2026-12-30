/**
 * ignoreDirectives.test.ts — pure-logic tests for the ignore-map parser.
 */

import * as assert from 'assert';
import {
  buildIgnoreMapFromSource,
  isIgnored,
} from '../../../src/server/features/diagnostics/rules/ignoreDirectives';

describe('ignoreDirectives', () => {
  it('returns clean map when nothing is present', () => {
    const map = buildIgnoreMapFromSource('<h1>$Title</h1>');
    assert.strictEqual(map.fileIgnore, false);
    assert.strictEqual(map.nextLineIgnores.size, 0);
    assert.strictEqual(map.disableRanges.length, 0);
  });

  it('recognises the file directive on line 0', () => {
    const map = buildIgnoreMapFromSource(
      '<%-- silverstripe-ignore file --%>\n<h1>$Title</h1>'
    );
    assert.strictEqual(map.fileIgnore, true);
  });

  it('ignores the file directive when it is not on line 0', () => {
    const map = buildIgnoreMapFromSource(
      '\n<%-- silverstripe-ignore file --%>\n<h1>$Title</h1>'
    );
    assert.strictEqual(map.fileIgnore, false);
  });

  it('adds the following line to nextLineIgnores', () => {
    const map = buildIgnoreMapFromSource(
      '<%-- silverstripe-ignore next-line --%>\n<h1>$Title</h1>'
    );
    assert.ok(map.nextLineIgnores.has(1));
    assert.ok(!map.nextLineIgnores.has(0));
  });

  it('records a disable+enable range', () => {
    const src = [
      'line 0',
      '<%-- silverstripe-ignore disable --%>',
      'line 2',
      '<%-- silverstripe-ignore enable --%>',
      'line 4',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    assert.strictEqual(map.disableRanges.length, 1);
    // The lines of the two directives themselves.
    assert.deepStrictEqual(map.disableRanges[0], [1, 3]);
  });

  it('isIgnored handles every variant', () => {
    const map = {
      fileIgnore: false,
      nextLineIgnores: new Set([3]),
      disableRanges: [[5, 7]] as [number, number][],
    };
    assert.strictEqual(isIgnored(3, map), true);
    assert.strictEqual(isIgnored(6, map), true);
    assert.strictEqual(isIgnored(8, map), false);
  });
});
