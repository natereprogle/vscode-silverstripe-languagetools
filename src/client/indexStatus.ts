/**
 * indexStatus.ts
 *
 * Shows in the status bar that the project is being indexed, and for a few seconds
 * afterwards what was found.  The server reports both, so this covers every full build:
 * at startup, after the Re-index command, and when many files change at once.
 */

import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';

import { IndexingNotification, type IndexingStatus } from '../shared/protocol';
import { isIndexingEnabled } from './indexPrompt';

/** How long the outcome stays visible. */
const VISIBLE_MS = 5000;

/**
 * Adds the status bar item, which is hidden until indexing starts.
 *
 * @param {Pick<vscode.ExtensionContext, 'subscriptions'>} context - The extension's
 *   context, which removes the item on deactivation.
 * @param {Pick<LanguageClient, 'onNotification'>} client - The client that hears from the
 *   server.
 * @param {number} visibleMs - Milliseconds before the outcome disappears.
 * @returns {void} Nothing.
 */
export function registerIndexStatus(
  context: Pick<vscode.ExtensionContext, 'subscriptions'>,
  client: Pick<LanguageClient, 'onNotification'>,
  visibleMs = VISIBLE_MS
): void {
  const item = vscode.window.createStatusBarItem('silverstripe.indexing', vscode.StatusBarAlignment.Left);
  item.name = 'SilverStripe Indexing';
  let timer: NodeJS.Timeout | undefined;

  context.subscriptions.push(
    item,
    {
      /**
       * Forgets a pending hide, as the item is gone by then.
       *
       * @returns {void} Nothing.
       */
      dispose: () => clearTimeout(timer),
    },
    client.onNotification(IndexingNotification, (status: IndexingStatus) => {
      // A new build may start while the outcome of the last is still visible.
      clearTimeout(timer);
      // Templates are indexed even when PHP is not, which is not worth mentioning to
      // someone who turned indexing off or has yet to answer the prompt.
      if (!isIndexingEnabled()) {
        item.hide();
        return;
      }
      [item.text, item.tooltip] = describe(status);
      item.show();
      if (status.state !== 'started') {
        timer = setTimeout(() => item.hide(), visibleMs);
      }
    })
  );
}

/**
 * Words a status for the status bar.
 *
 * @param {IndexingStatus} status - What the server reported.
 * @returns {[text: string, tooltip: string]} The text with its icon, and the tooltip.
 */
function describe(status: IndexingStatus): [text: string, tooltip: string] {
  switch (status.state) {
    case 'started':
      return ['$(sync~spin) SilverStripe: Indexing...', 'Indexing PHP classes and templates'];
    case 'finished': {
      const { classCount, templateCount, durationMs } = status.result;
      return [
        `$(check) SilverStripe: ${classCount} classes, ${templateCount} templates`,
        `Indexed in ${durationMs} ms`,
      ];
    }
    case 'failed':
      return ['$(warning) SilverStripe: Indexing failed', 'See Output > SilverStripe Language Tools'];
  }
}
