/**
 * index.ts  (indexer module entry point)
 *
 * Re-exports the public API from the indexer sub-modules.
 */

export type { PhpMember, PhpClassInfo, PhpIndex } from './phpIndexer';
export {
  buildIndex,
  updateIndexForFile,
  getMembersInHierarchy,
  findAllMemberMatches,
  memberMatchesVariable,
  serialiseIndex,
  deserialiseIndex,
  parsePhpContent,
} from './phpIndexer';

export {
  parseUsedByDirective,
  resolveClassCandidates,
  resolveUsedByPaths,
  findLayoutParentTemplatePaths,
} from './ssClassResolver';

export { registerIndexerSupport } from './indexerManager';
