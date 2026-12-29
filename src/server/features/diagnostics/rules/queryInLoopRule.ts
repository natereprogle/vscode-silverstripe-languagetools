/**
 * queryInLoopRule.ts  —  SS_H003
 *
 * Points out relations read inside a loop, such as `$Author.Name` in
 * `<% loop $Posts %>`.  Each item runs its own query, so a list of 50 posts
 * needs 51.
 *
 * It stays quiet when the relation is passed to `eagerLoad()` anywhere in the
 * project, and inside `<% cached %>`, which is the usual cure.
 */

import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { lineAtOffset } from '../../../util/offset';
import { matchBlocks } from '../../../util/ssTags';
import type { PhpIndex } from '../../indexer/phpIndex';
import type { ScopedLookup } from '../../template/scopedLookups';
import type { Scope, TemplateModel } from '../../template/templateModel';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';

export const CODE_QUERY_IN_LOOP = 'SS_H003';

export interface QueryInLoopIssue {
  relation: string;
  start: number;
  end: number;
}

export function detectQueriesInLoops(
  source: string,
  lookups: readonly ScopedLookup[],
  model: TemplateModel,
  php: PhpIndex,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): QueryInLoopIssue[] {
  const isCached = cachedAt(source);
  const issues: QueryInLoopIssue[] = [];
  /** Reading a relation twice on one item only queries once. */
  const seen = new Map<Scope, Set<string>>();

  for (const { segments, scopes, start } of lookups) {
    // `$Up.Author` belongs to an item outside this loop, which keeps it.
    if (!scopes.some((s) => s.isLoop) || /^(?:Up|Top)$/.test(segments[0].name) || isCached(start)) {
      continue;
    }
    const at = segments.findIndex(
      (_, i) => model.resolve(scopes, segments.slice(0, i + 1))?.member?.kind === 'relation'
    );
    if (at === -1) {
      continue;
    }
    const segment = segments[at];
    const path = segments.slice(0, at + 1).map((s) => s.name).join('.');
    const scope = scopes[scopes.length - 1];
    const known = seen.get(scope) ?? new Set();
    if (
      !known.has(path) &&
      !php.isEagerLoaded(segment.name) &&
      !isIgnored(lineAtOffset(source, segment.start), ignoreMap)
    ) {
      issues.push({ relation: segment.name, start: segment.start, end: segment.end });
    }
    seen.set(scope, known.add(path));
  }
  return issues;
}

/** Whether the innermost cache block around an offset caches it. */
function cachedAt(source: string): (offset: number) => boolean {
  const blocks = matchBlocks(source).pairs.filter((p) => /^(?:cached|cacheblock|uncached)$/.test(p.open.keyword));
  return (offset) => {
    const around = blocks.filter((b) => b.open.end <= offset && offset < b.close.start);
    const innermost = around.sort((a, b) => b.open.start - a.open.start)[0];
    return innermost !== undefined && innermost.open.keyword !== 'uncached';
  };
}

export const queryInLoopRule: DiagnosticRule = {
  code: CODE_QUERY_IN_LOOP,
  setting: 'queriesInLoops',
  defaultLevel: 'hint',
  collect({ source, document, ignoreMap, out, project, lookups }) {
    const issues = detectQueriesInLoops(source, lookups(), project.model, project.php, ignoreMap);
    for (const { relation, start, end } of issues) {
      out.push({
        range: { start: document.positionAt(start), end: document.positionAt(end) },
        message:
          `"${relation}" runs a separate query for each item in this loop. If the list comes from your PHP, ` +
          `load them together with ->eagerLoad('${relation}'), or wrap the loop in <% cached %>.`,
        code: CODE_QUERY_IN_LOOP,
        source: DIAGNOSTIC_SOURCE,
      });
    }
  },
};
