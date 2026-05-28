/**
 * onAutoCloseTag.ts
 *
 * Custom request handler for `silverstripe/autoCloseTag`.  The client
 * detects the `>` keystroke and asks us "what should I insert?"; the
 * decision logic lives in `features/autoClose/decideAutoClose.ts`.
 */

import type {
  AutoCloseTagParams,
  AutoCloseTagResult,
} from '../../shared/protocol';
import { documents } from '../documents';
import { logDebug, logError } from '../logger';
import { getAutoCloseInsertion } from '../features/autoClose/decideAutoClose';

export function handleAutoCloseTag(
  params: AutoCloseTagParams
): AutoCloseTagResult | null {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return null;
  }
  try {
    const offset = document.offsetAt(params.position);
    const result = getAutoCloseInsertion(document.getText(), offset, params.settings);
    if (!result) {
      logDebug('Auto-close skipped: no matching opener.', {
        uri: document.uri,
        offset,
      });
      return null;
    }
    logDebug('Auto-close decision returned.', {
      uri: document.uri,
      kind: result.kind,
    });
    return {
      snippet: result.snippet,
      insertPosition: { line: result.position.line, character: result.position.character },
      kind: result.kind,
    };
  } catch (error) {
    logError('Auto-close handler failed.', error, { uri: document.uri });
    return null;
  }
}
