/**
 * unresolvedIncludeRule.test.ts
 *
 * Unit tests for the SS_W002 unresolved-include rule's pure functions:
 *   - buildIncludeCandidatePaths()   — candidate path builder
 *   - canResolveInclude()            — checks whether any candidate exists
 *   - detectUnresolvedIncludes()     — full detector
 *
 * All tests are pure (no VS Code runtime or real filesystem required).
 * File-existence is simulated via a `checkExists` callback.
 */

import * as assert from 'assert';
import * as path from 'path';
import {
  buildIncludeCandidatePaths,
  canResolveInclude,
  detectUnresolvedIncludes,
  type UnresolvedIncludeIssue,
} from '../../providers/rules/unresolvedIncludeRule';
import { buildIgnoreMapFromSource } from '../../providers/diagnosticsProvider';
import type { IgnoreMap } from '../../providers/diagnosticsProvider';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function emptyIgnoreMap(): IgnoreMap {
  return { fileIgnore: false, nextLineIgnores: new Set(), disableRanges: [] };
}

/**
 * Create a `checkExists` mock that returns `true` only for paths that match
 * one of the listed `existingPaths` (normalised to forward-slashes for
 * cross-platform comparison).
 */
function makeChecker(existingPaths: string[]): (p: string) => boolean {
  const normalised = new Set(existingPaths.map((p) => p.replace(/\\/g, '/')));
  return (p: string) => normalised.has(p.replace(/\\/g, '/'));
}

// ─── buildIncludeCandidatePaths ───────────────────────────────────────────────

describe('unresolvedIncludeRule - buildIncludeCandidatePaths()', () => {
  it('simple name → Includes/Name.ss then Name.ss', () => {
    const candidates = buildIncludeCandidatePaths('SideBar');
    assert.deepStrictEqual(candidates, [
      path.join('Includes', 'SideBar.ss'),
      'SideBar.ss',
    ]);
  });

  it('slash-namespaced name → Namespace/Includes/Name.ss then Namespace/Name.ss', () => {
    const candidates = buildIncludeCandidatePaths('MyNamespace/SideBar');
    assert.deepStrictEqual(candidates, [
      path.join('MyNamespace', 'Includes', 'SideBar.ss'),
      path.join('MyNamespace', 'SideBar.ss'),
    ]);
  });

  it('backslash-namespaced name is normalised to forward-slash', () => {
    const candidates = buildIncludeCandidatePaths('MyNamespace\\SideBar');
    assert.deepStrictEqual(candidates, [
      path.join('MyNamespace', 'Includes', 'SideBar.ss'),
      path.join('MyNamespace', 'SideBar.ss'),
    ]);
  });

  it('multi-segment namespace → deep Includes/ insertion', () => {
    const candidates = buildIncludeCandidatePaths('Foo/Bar/Baz');
    assert.deepStrictEqual(candidates, [
      path.join('Foo', 'Bar', 'Includes', 'Baz.ss'),
      path.join('Foo', 'Bar', 'Baz.ss'),
    ]);
  });

  it('returns exactly 2 candidates', () => {
    assert.strictEqual(buildIncludeCandidatePaths('Anything').length, 2);
  });
});

// ─── canResolveInclude ────────────────────────────────────────────────────────

describe('unresolvedIncludeRule - canResolveInclude()', () => {
  const templateDir = '/project/templates';

  it('resolves when the Includes/ candidate exists', () => {
    const check = makeChecker([`/project/templates/Includes/SideBar.ss`]);
    assert.strictEqual(canResolveInclude('SideBar', [templateDir], check), true);
  });

  it('resolves when the fallback candidate (no Includes/) exists', () => {
    const check = makeChecker([`/project/templates/SideBar.ss`]);
    assert.strictEqual(canResolveInclude('SideBar', [templateDir], check), true);
  });

  it('resolves a namespaced include via the Includes/ candidate', () => {
    const check = makeChecker([`/project/templates/MyNS/Includes/Widget.ss`]);
    assert.strictEqual(canResolveInclude('MyNS/Widget', [templateDir], check), true);
  });

  it('resolves a namespaced include via the fallback candidate', () => {
    const check = makeChecker([`/project/templates/MyNS/Widget.ss`]);
    assert.strictEqual(canResolveInclude('MyNS/Widget', [templateDir], check), true);
  });

  it('returns false when neither candidate exists', () => {
    const check = makeChecker([]);
    assert.strictEqual(canResolveInclude('SideBar', [templateDir], check), false);
  });

  it('returns false when no templateDirs are provided', () => {
    const check = makeChecker([`/project/templates/Includes/SideBar.ss`]);
    assert.strictEqual(canResolveInclude('SideBar', [], check), false);
  });

  it('searches all template dirs and resolves from a second one', () => {
    const dir1 = '/project/app/templates';
    const dir2 = '/project/themes/default/templates';
    const check = makeChecker([`/project/themes/default/templates/Includes/Nav.ss`]);
    assert.strictEqual(canResolveInclude('Nav', [dir1, dir2], check), true);
  });

  it('prefers the first (Includes/) candidate — check stops early', () => {
    const checkedPaths: string[] = [];
    const check = (p: string): boolean => {
      checkedPaths.push(p);
      return p.includes('Includes');
    };
    canResolveInclude('SideBar', ['/t'], check);
    // The second candidate should never be probed once the first is found.
    assert.strictEqual(checkedPaths.length, 1);
  });
});

// ─── detectUnresolvedIncludes ─────────────────────────────────────────────────

describe('unresolvedIncludeRule - detectUnresolvedIncludes()', () => {
  const templateDir = '/project/templates';

  // Helper: run detection with the Includes/SideBar.ss path available.
  function withSideBar(source: string, ignoreMap = emptyIgnoreMap()): UnresolvedIncludeIssue[] {
    const check = makeChecker([`/project/templates/Includes/SideBar.ss`]);
    return detectUnresolvedIncludes(source, [templateDir], check, ignoreMap);
  }

  // Helper: run detection with no files on disk.
  function withNone(source: string, ignoreMap = emptyIgnoreMap()): UnresolvedIncludeIssue[] {
    return detectUnresolvedIncludes(source, [templateDir], () => false, ignoreMap);
  }

  it('returns empty when there are no include tags', () => {
    assert.deepStrictEqual(withNone('<h1>$Title</h1>'), []);
  });

  it('returns empty when the include resolves successfully', () => {
    const src = '<% include SideBar %>';
    assert.deepStrictEqual(withSideBar(src), []);
  });

  it('reports one issue for an unresolvable include', () => {
    const src = '<% include MissingNav %>';
    const issues = withNone(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].templateName, 'MissingNav');
  });

  it('reports the correct line for an include on line 0', () => {
    const src = '<% include MissingNav %>';
    const issues = withNone(src);
    assert.strictEqual(issues[0].line, 0);
  });

  it('reports the correct line for an include on line 2', () => {
    const src = 'line0\nline1\n<% include MissingNav %>';
    const issues = withNone(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].line, 2);
  });

  it('charOffset points to the start of the template name within the source', () => {
    const src = '<% include MissingNav %>';
    const issues = withNone(src);
    // Verify that slicing from charOffset yields the template name.
    const { charOffset, templateName } = issues[0];
    assert.strictEqual(src.slice(charOffset, charOffset + templateName.length), 'MissingNav');
  });

  it('reports multiple unresolvable includes in one document', () => {
    const src = '<% include Missing1 %>\n<% include Missing2 %>';
    const issues = withNone(src);
    assert.strictEqual(issues.length, 2);
    const names = issues.map((i) => i.templateName).sort();
    assert.deepStrictEqual(names, ['Missing1', 'Missing2']);
  });

  it('only reports unresolvable includes (not resolvable ones)', () => {
    const src = '<% include SideBar %>\n<% include MissingNav %>';
    const issues = withSideBar(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].templateName, 'MissingNav');
  });

  it('handles a namespaced include that resolves', () => {
    const check = makeChecker([`/project/templates/MyNS/Includes/Widget.ss`]);
    const src = '<% include MyNS/Widget %>';
    const issues = detectUnresolvedIncludes(src, [templateDir], check, emptyIgnoreMap());
    assert.deepStrictEqual(issues, []);
  });

  it('reports a namespaced include that does not resolve', () => {
    const src = '<% include MyNS/MissingWidget %>';
    const issues = withNone(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].templateName, 'MyNS/MissingWidget');
  });

  it('handles backslash namespace separator', () => {
    const check = makeChecker([`/project/templates/MyNS/Includes/Widget.ss`]);
    const src = '<% include MyNS\\Widget %>';
    const issues = detectUnresolvedIncludes(src, [templateDir], check, emptyIgnoreMap());
    assert.deepStrictEqual(issues, []);
  });

  it('returns empty when templateDirs is empty (avoids false positives)', () => {
    const src = '<% include MissingNav %>';
    // No template dirs → rule skips the check entirely.
    const issues = detectUnresolvedIncludes(src, [], () => false, emptyIgnoreMap());
    assert.deepStrictEqual(issues, []);
  });

  it('suppresses a finding when the include line is covered by a next-line directive', () => {
    const src = [
      '<%-- silverstripe-ignore next-line --%>',
      '<% include MissingNav %>',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    const issues = withNone(src, map);
    assert.deepStrictEqual(issues, []);
  });

  it('suppresses all findings when fileIgnore is set', () => {
    const src = '<%-- silverstripe-ignore file --%>\n<% include MissingNav %>';
    const map = buildIgnoreMapFromSource(src);
    // fileIgnore is on line 0 but detectUnresolvedIncludes resolves line for
    // template name — both should be suppressed via isIgnored.
    const issues = withNone(src, map);
    assert.deepStrictEqual(issues, []);
  });

  it('suppresses findings inside a disable/enable block', () => {
    const src = [
      '<%-- silverstripe-ignore disable --%>',
      '<% include MissingNav %>',
      '<%-- silverstripe-ignore enable --%>',
    ].join('\n');
    const map = buildIgnoreMapFromSource(src);
    const issues = withNone(src, map);
    assert.deepStrictEqual(issues, []);
  });

  it('does not flag include tags inside SS template comments', () => {
    // <%-- ... --%> template comments are masked before scanning, so
    // any include tags inside them must never produce a diagnostic.
    const src = '<%-- <% include MissingNav %> --%>';
    const issues = withNone(src);
    assert.deepStrictEqual(issues, []);
  });

  it('does not flag include tags inside HTML comments', () => {
    const src = '<!-- <% include MissingNav %> -->';
    const issues = withNone(src);
    assert.deepStrictEqual(issues, []);
  });

  it('handles includes with extra arguments gracefully', () => {
    // <% include SideBar With=$Param %> — the template name is just 'SideBar'.
    const check = makeChecker([`/project/templates/Includes/SideBar.ss`]);
    const src = '<% include SideBar With=$Param %>';
    const issues = detectUnresolvedIncludes(src, [templateDir], check, emptyIgnoreMap());
    assert.deepStrictEqual(issues, []);
  });

  it('correctly identifies the template name even when With arguments follow', () => {
    const src = '<% include MissingNav With=$Param %>';
    const issues = withNone(src);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].templateName, 'MissingNav');
  });
});
