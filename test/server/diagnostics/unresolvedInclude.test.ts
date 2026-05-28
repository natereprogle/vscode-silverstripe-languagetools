/**
 * unresolvedInclude.test.ts — pure-logic tests for SS_W002 helpers.
 */

import * as assert from 'assert';
import * as path from 'path';
import {
  buildIncludeCandidatePaths,
  canResolveInclude,
  detectUnresolvedIncludes,
} from '../../../src/server/features/diagnostics/rules/unresolvedIncludeRule';
import { buildIgnoreMapFromSource } from '../../../src/server/features/diagnostics/rules/ignoreDirectives';

describe('unresolvedIncludeRule', () => {
  describe('buildIncludeCandidatePaths()', () => {
    it('handles bare template names', () => {
      assert.deepStrictEqual(buildIncludeCandidatePaths('SideBar'), [
        path.join('Includes', 'SideBar.ss'),
        'SideBar.ss',
      ]);
    });

    it('handles namespaced template names with slashes', () => {
      assert.deepStrictEqual(buildIncludeCandidatePaths('NS/SideBar'), [
        path.join('NS', 'Includes', 'SideBar.ss'),
        path.join('NS', 'SideBar.ss'),
      ]);
    });

    it('handles backslash-namespaced template names', () => {
      assert.deepStrictEqual(buildIncludeCandidatePaths('NS\\SideBar'), [
        path.join('NS', 'Includes', 'SideBar.ss'),
        path.join('NS', 'SideBar.ss'),
      ]);
    });
  });

  describe('canResolveInclude()', () => {
    it('returns true when callback says the candidate exists', () => {
      const ok = canResolveInclude(
        'Foo',
        ['/abs/templates'],
        (p) => p === path.join('/abs/templates', 'Includes', 'Foo.ss')
      );
      assert.strictEqual(ok, true);
    });

    it('returns false when nothing matches', () => {
      assert.strictEqual(
        canResolveInclude('Foo', ['/abs/templates'], () => false),
        false
      );
    });
  });

  describe('detectUnresolvedIncludes()', () => {
    it('emits nothing in single-file mode (no template dirs)', () => {
      const issues = detectUnresolvedIncludes(
        '<% include Foo %>',
        [],
        () => true,
        buildIgnoreMapFromSource('')
      );
      assert.deepStrictEqual(issues, []);
    });

    it('emits a finding for unresolved include', () => {
      const issues = detectUnresolvedIncludes(
        '<% include NoSuch %>',
        ['/abs/templates'],
        () => false,
        buildIgnoreMapFromSource('')
      );
      assert.strictEqual(issues.length, 1);
      assert.strictEqual(issues[0].templateName, 'NoSuch');
    });

    it('skips includes inside comments', () => {
      const issues = detectUnresolvedIncludes(
        '<%-- <% include NoSuch %> --%>',
        ['/abs/templates'],
        () => false,
        buildIgnoreMapFromSource('')
      );
      assert.deepStrictEqual(issues, []);
    });
  });
});
