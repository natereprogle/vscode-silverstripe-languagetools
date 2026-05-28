/**
 * ssClassResolver.test.ts — template→class FQCN tests.
 */

import * as assert from 'assert';
import * as path from 'path';
import {
  parseUsedByDirective,
  resolveClassCandidates,
  findLayoutParentTemplatePaths,
} from '../../../src/server/features/indexer/ssClassResolver';

describe('ssClassResolver', () => {
  describe('parseUsedByDirective()', () => {
    it('parses comma-separated paths on line 1', () => {
      assert.deepStrictEqual(
        parseUsedByDirective('<%-- used-by: a.php, b.php --%>\n<p/>'),
        ['a.php', 'b.php']
      );
    });

    it('returns empty when missing', () => {
      assert.deepStrictEqual(parseUsedByDirective('<p/>'), []);
    });
  });

  describe('resolveClassCandidates()', () => {
    it('handles flat templates folder', () => {
      const root = '/proj';
      const tmpl = path.join(root, 'app', 'templates', 'HomePage.ss');
      const got = resolveClassCandidates(tmpl, [root]);
      assert.deepStrictEqual(got, ['HomePage']);
    });

    it('handles namespaced templates folder', () => {
      const root = '/proj';
      const tmpl = path.join(root, 'app', 'templates', 'App', 'Page', 'HomePage.ss');
      const got = resolveClassCandidates(tmpl, [root]);
      assert.deepStrictEqual(got, ['App\\Page\\HomePage', 'HomePage']);
    });

    it('strips Layout type folder', () => {
      const root = '/proj';
      const tmpl = path.join(root, 'app', 'templates', 'Layout', 'HomePage.ss');
      const got = resolveClassCandidates(tmpl, [root]);
      assert.deepStrictEqual(got, ['HomePage']);
    });
  });

  describe('findLayoutParentTemplatePaths()', () => {
    it('removes Layout segment to find sibling template', () => {
      const root = '/proj';
      const tmpl = path.join(root, 'app', 'templates', 'Layout', 'HomePage.ss');
      const got = findLayoutParentTemplatePaths(tmpl, [root]);
      assert.deepStrictEqual(got, [path.join(root, 'app', 'templates', 'HomePage.ss')]);
    });

    it('returns empty when not inside a Layout folder', () => {
      const root = '/proj';
      const tmpl = path.join(root, 'app', 'templates', 'HomePage.ss');
      assert.deepStrictEqual(findLayoutParentTemplatePaths(tmpl, [root]), []);
    });
  });
});
