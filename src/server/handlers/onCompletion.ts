/**
 * onCompletion.ts
 *
 * `textDocument/completion` handler.  Dispatches per embedded mode.
 */

import type {
  CompletionItem,
  CompletionList,
  CompletionParams,
} from 'vscode-languageserver/node';

import { documents } from '../documents';
import { logDebug, logError } from '../logger';
import { getModeAt, buildVirtualDocument, getEmbeddedService } from '../features/embedded/modeService';
import { provideSilverStripeCompletions } from '../features/silverstripe/completion';

export function handleCompletion(
  params: CompletionParams
): CompletionList | CompletionItem[] | null {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return null;
  }

  try {
    const mode = getModeAt(document, params.position);
    logDebug('Completion request received.', {
      uri: document.uri,
      mode,
      triggerCharacter: params.context?.triggerCharacter ?? null,
    });

    if (mode === 'silverstripe-comment') {
      return null;
    }
    if (mode === 'silverstripe') {
      return provideSilverStripeCompletions(document, params.position);
    }
    // Embedded HTML / CSS / JS
    const service = getEmbeddedService(mode);
    const virtual = buildVirtualDocument(document, mode);
    return service.doComplete(virtual, params.position);
  } catch (error) {
    logError('Completion handler failed.', error, { uri: document.uri });
    return null;
  }
}
