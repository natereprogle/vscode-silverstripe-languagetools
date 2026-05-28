/**
 * onCodeAction.ts — `textDocument/codeAction` handler.
 */

import type { CodeAction, CodeActionParams } from 'vscode-languageserver/node';

import { documents } from '../documents';
import { logError } from '../logger';
import { buildCodeActions } from '../features/diagnostics/codeActions';

export function handleCodeAction(params: CodeActionParams): CodeAction[] {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return [];
  }
  try {
    return buildCodeActions(params, document);
  } catch (error) {
    logError('CodeAction handler failed.', error, { uri: document.uri });
    return [];
  }
}
