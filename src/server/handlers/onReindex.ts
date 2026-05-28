/**
 * onReindex.ts
 *
 * Custom request handler for `silverstripe/reindex`.  Triggered by the
 * client's `silverstripe.reindexProject` command.
 */

import type { ReindexParams, ReindexResult } from '../../shared/protocol';
import { logInfo } from '../logger';
import { getIndexService } from '../features/indexer/indexService';

export async function handleReindex(
  params: ReindexParams
): Promise<ReindexResult> {
  logInfo('Reindex requested.', { force: params.force ?? false });
  const result = await getIndexService().start(params.force ?? true);
  return result;
}
