/**
 * ssClassResolver.test.ts
 *
 * Unit tests for the SilverStripe template-to-class resolver.
 * Tests cover:
 *   - parseUsedByDirective()
 *   - resolveClassCandidates()  (via path-based scenarios, no disk access)
 *   - findLayoutParentTemplatePaths()
 *
 * All tests are pure (no VS Code workspace FS required for parseUsedByDirective;
 * resolveClassCandidates requires a workspaceFolders stub that maps paths).
 */

import * as assert from 'assert';
import * as path from 'path';
import {
  parseUsedByDirective,
  resolveClassCandidates,
  findLayoutParentTemplatePaths,
} from '../../indexer/ssClassResolver';

// ─── Stub helpers ─────────────────────────────────────────────────────────────

/**
 * Build a minimal WorkspaceFolder-like array compatible with the resolver
 * functions (they only need `folder.uri.fsPath`).
 */
function wsFolder(fsPath: string): { uri: { fsPath: string } } {
  return { uri: { fsPath } };
}

// ─── parseUsedByDirective ─────────────────────────────────────────────────────

describe('ssClassResolver - parseUsedByDirective()', () => {
  it('returns empty array when no directive is present', () => {
    const result = parseUsedByDirective('<h1>$Title</h1>');
    assert.deepStrictEqual(result, []);
  });

  it('parses a single path from the directive', () => {
    const src = '<%-- used-by: app/src/Page.php --%>\n<h1>$Title</h1>';
    const result = parseUsedByDirective(src);
    assert.deepStrictEqual(result, ['app/src/Page.php']);
  });

  it('parses multiple comma-separated paths', () => {
    const src = '<%-- used-by: app/src/Page.php, app/src/HomePage.php --%>\n<h1>$Title</h1>';
    const result = parseUsedByDirective(src);
    assert.deepStrictEqual(result, ['app/src/Page.php', 'app/src/HomePage.php']);
  });

  it('trims whitespace from each path', () => {
    const src = '<%-- used-by:  app/src/Page.php ,  app/src/Post.php  --%>';
    const result = parseUsedByDirective(src);
    assert.deepStrictEqual(result, ['app/src/Page.php', 'app/src/Post.php']);
  });

  it('ignores the directive if it is not on line 1', () => {
    const src = '<h1>Hello</h1>\n<%-- used-by: app/src/Page.php --%>';
    const result = parseUsedByDirective(src);
    assert.deepStrictEqual(result, []);
  });

  it('filters out empty entries after splitting', () => {
    const src = '<%-- used-by: app/src/Page.php,,app/src/Post.php --%>';
    const result = parseUsedByDirective(src);
    // Commas with no content produce empty strings, which are filtered.
    assert.ok(!result.includes(''), 'empty entries should be removed');
  });
});

// ─── resolveClassCandidates ───────────────────────────────────────────────────

describe('ssClassResolver - resolveClassCandidates()', () => {
  const wsRoot = '/workspace';
  const folders = [wsFolder(wsRoot)] as unknown as readonly import('vscode').WorkspaceFolder[];

  it('returns empty array when template is not inside a templates/ folder', () => {
    const result = resolveClassCandidates(
      path.join(wsRoot, 'views', 'Page.ss'),
      folders
    );
    assert.deepStrictEqual(result, []);
  });

  it('resolves a simple top-level class name', () => {
    const templatePath = path.join(wsRoot, 'templates', 'Page.ss');
    const result = resolveClassCandidates(templatePath, folders);
    assert.ok(result.includes('Page'), `expected 'Page' in ${JSON.stringify(result)}`);
  });

  it('builds namespaced FQCN from sub-folder path', () => {
    const templatePath = path.join(wsRoot, 'templates', 'App', 'Model', 'BlogPost.ss');
    const result = resolveClassCandidates(templatePath, folders);
    assert.ok(
      result.includes('App\\Model\\BlogPost'),
      `expected namespace in ${JSON.stringify(result)}`
    );
  });

  it('strips the Layout type folder', () => {
    const templatePath = path.join(wsRoot, 'templates', 'Layout', 'Page.ss');
    const result = resolveClassCandidates(templatePath, folders);
    // Layout stripped → 'Page'
    assert.ok(result.includes('Page'), `expected 'Page' after stripping Layout`);
    assert.ok(!result.some((r) => r.includes('Layout')), 'Layout folder should be stripped');
  });

  it('strips the Includes type folder', () => {
    const templatePath = path.join(wsRoot, 'templates', 'Includes', 'Header.ss');
    const result = resolveClassCandidates(templatePath, folders);
    assert.ok(result.includes('Header'));
    assert.ok(!result.some((r) => r.includes('Includes')));
  });

  it('handles namespaced path with Layout type folder', () => {
    const templatePath = path.join(wsRoot, 'templates', 'App', 'Model', 'Layout', 'BlogPost.ss');
    const result = resolveClassCandidates(templatePath, folders);
    assert.ok(result.includes('App\\Model\\BlogPost'));
  });

  it('includes a short-name fallback as secondary candidate', () => {
    const templatePath = path.join(wsRoot, 'templates', 'App', 'Model', 'BlogPost.ss');
    const result = resolveClassCandidates(templatePath, folders);
    // Primary: 'App\Model\BlogPost', secondary: 'BlogPost'
    assert.ok(result.length >= 2, 'should have at least 2 candidates');
    assert.ok(result.includes('BlogPost'), 'short name should be a fallback candidate');
  });

  it('handles templates inside a theme directory', () => {
    const templatePath = path.join(wsRoot, 'themes', 'myTheme', 'templates', 'Layout', 'Page.ss');
    const result = resolveClassCandidates(templatePath, folders);
    assert.ok(result.includes('Page'));
  });
});

// ─── findLayoutParentTemplatePaths ────────────────────────────────────────────

describe('ssClassResolver - findLayoutParentTemplatePaths()', () => {
  const wsRoot = '/workspace';
  const folders = [wsFolder(wsRoot)] as unknown as readonly import('vscode').WorkspaceFolder[];

  it('returns empty array for a template not in a Layout folder', () => {
    const templatePath = path.join(wsRoot, 'templates', 'Page.ss');
    const result = findLayoutParentTemplatePaths(templatePath, folders);
    assert.deepStrictEqual(result, []);
  });

  it('returns the parent template path for a Layout template', () => {
    const templatePath = path.join(wsRoot, 'templates', 'Layout', 'Page.ss');
    const result = findLayoutParentTemplatePaths(templatePath, folders);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0], path.join(wsRoot, 'templates', 'Page.ss'));
  });

  it('handles namespaced Layout templates', () => {
    const templatePath = path.join(wsRoot, 'templates', 'App', 'Model', 'Layout', 'Post.ss');
    const result = findLayoutParentTemplatePaths(templatePath, folders);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0], path.join(wsRoot, 'templates', 'App', 'Model', 'Post.ss'));
  });

  it('returns empty array for a template outside a templates/ folder', () => {
    const templatePath = path.join(wsRoot, 'views', 'Layout', 'Page.ss');
    const result = findLayoutParentTemplatePaths(templatePath, folders);
    assert.deepStrictEqual(result, []);
  });
});
