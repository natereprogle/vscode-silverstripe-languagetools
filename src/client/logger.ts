/**
 * logger.ts (client)
 *
 * Single VS Code OutputChannel used for both client lifecycle messages and
 * (via `vscode-languageclient`'s `outputChannel` option) all LSP traces.
 */

import * as vscode from 'vscode';

/** The name in the list of the Output panel. */
const OUTPUT_CHANNEL_NAME = 'SilverStripe Language Tools';

/** Created on first use. Null until then. */
let channel: vscode.LogOutputChannel | null = null;

/**
 * The channel that everything is written to.
 *
 * @returns {vscode.LogOutputChannel} The one channel, created if it does not exist yet.
 */
export function getOutputChannel(): vscode.LogOutputChannel {
  if (channel === null) {
    channel = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true });
  }
  return channel;
}

/**
 * Writes a message for something that went as expected.
 *
 * @param {string} message - What happened.
 * @param {Record<string, unknown>} context - Details, added as JSON.
 * @returns {void} Nothing.
 */
export function logInfo(message: string, context?: Record<string, unknown>): void {
  getOutputChannel().info(`${message}${stringifyContext(context)}`);
}

/**
 * Writes a message for something that failed.
 *
 * @param {string} message - What failed.
 * @param {unknown} error - What was thrown.  The stack is written when it has one.
 * @param {Record<string, unknown>} context - Details, added as JSON.
 * @returns {void} Nothing.
 */
export function logError(
  message: string,
  error?: unknown,
  context?: Record<string, unknown>
): void {
  // Not everything that is thrown is an `Error`, and not every `Error` has a stack.
  const tail =
    error === undefined
      ? ''
      : `\n${error instanceof Error ? error.stack ?? error.message : String(error)}`;
  getOutputChannel().error(`${message}${stringifyContext(context)}${tail}`);
}

/**
 * The details as they follow a message.
 *
 * @param {Record<string, unknown>} context - The details, if any.
 * @returns {string} The text, starting with a separator, or empty when there are none.
 */
function stringifyContext(context?: Record<string, unknown>): string {
  if (!context || Object.keys(context).length === 0) {
    return '';
  }
  // Logging must not fail, even for an object that refers to itself.
  try {
    return ` | context=${JSON.stringify(context)}`;
  } catch {
    return ' | context=[unserialisable]';
  }
}
