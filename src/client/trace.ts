/**
 * trace.ts
 *
 * Applies `silverstripe.trace.server`.  The client library would otherwise only
 * trace when the whole output channel is set to VS Code's Trace level.
 */

import * as vscode from 'vscode';
import { Trace, type LanguageClient } from 'vscode-languageclient/node';

import { getOutputChannel } from './logger';

/**
 * Reads `silverstripe.trace.server`.
 *
 * @returns {Trace} The level in the client library's own terms. Off when the setting is
 *   missing.
 */
function traceLevel(): Trace {
  return Trace.fromString(vscode.workspace.getConfiguration('silverstripe').get('trace.server', 'off'));
}

/**
 * The shared output channel, showing traces whenever tracing is on.
 *
 * @returns {vscode.LogOutputChannel} A stand-in for the output channel that differs only
 *   in its `trace` method.
 */
export function createTraceChannel(): vscode.LogOutputChannel {
  return new Proxy(getOutputChannel(), {
    /**
     * Answers `trace` with a function that writes at the info level, so that traces show
     * without the channel being set to Trace.
     *
     * @param {vscode.LogOutputChannel} channel - The real output channel.
     * @param {string | symbol} property - What is being read from it.
     * @returns {any} The property, or the replacement for `trace`.
     */
    get(channel, property) {
      if (property === 'trace') {
        return (message: string) => channel.info(message);
      }
      // Methods are bound, as the real channel would not work with the stand-in as
      // `this`.
      const value: unknown = Reflect.get(channel, property, channel);
      return typeof value === 'function' ? value.bind(channel) : value;
    },
  });
}

/**
 * Call once the client has started, as the library sets its own level first.
 *
 * @param {vscode.ExtensionContext} context - The extension's context, which removes the
 *   listeners on deactivation.
 * @param {LanguageClient} client - The started client.
 * @returns {void} Nothing.
 */
export function registerTrace(context: vscode.ExtensionContext, client: LanguageClient): void {
  /**
   * Sets the client's level to what the setting says now.
   *
   * @returns {void} Nothing.  It does not wait for the client.
   */
  const apply = (): void => void client.setTrace(traceLevel());
  apply();
  context.subscriptions.push(
    // The library also changes its level with the channel's, so set ours again after
    // that.
    vscode.workspace.onDidChangeConfiguration(apply),
    getOutputChannel().onDidChangeLogLevel(apply)
  );
}
