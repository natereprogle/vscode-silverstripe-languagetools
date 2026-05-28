/**
 * onHover.ts — `textDocument/hover` handler.
 */

import type { Hover, HoverParams } from 'vscode-languageserver/node';

import { documents } from '../documents';
import { logDebug, logError } from '../logger';
import {
  buildVirtualDocument,
  getEmbeddedService,
  getModeAt,
} from '../features/embedded/modeService';
import { provideSilverStripeHover } from '../features/silverstripe/hover';

export function handleHover(params: HoverParams): Hover | null {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return null;
  }
  try {
    const mode = getModeAt(document, params.position);
    logDebug('Hover request received.', { uri: document.uri, mode });

    if (mode === 'silverstripe' || mode === 'silverstripe-comment') {
      return provideSilverStripeHover(document, params.position);
    }
    const service = getEmbeddedService(mode);
    const virtual = buildVirtualDocument(document, mode);
    return service.doHover(virtual, params.position);
  } catch (error) {
    logError('Hover handler failed.', error, { uri: document.uri });
    return null;
  }
}
