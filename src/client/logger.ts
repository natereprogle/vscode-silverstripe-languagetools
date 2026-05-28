/**
 * logger.ts (client)
 *
 * Single VS Code OutputChannel used for both client lifecycle messages and
 * (via `vscode-languageclient`'s `outputChannel` option) all LSP traces.
 */

import * as vscode from 'vscode';

const OUTPUT_CHANNEL_NAME = 'SilverStripe Language Tools';

let channel: vscode.LogOutputChannel | null = null;

export function getOutputChannel(): vscode.LogOutputChannel {
  if (channel === null) {
    channel = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true });
  }
  return channel;
}

export function logInfo(message: string, context?: Record<string, unknown>): void {
  getOutputChannel().info(`${message}${stringifyContext(context)}`);
}

export function logWarn(message: string, context?: Record<string, unknown>): void {
  getOutputChannel().warn(`${message}${stringifyContext(context)}`);
}

export function logError(
  message: string,
  error?: unknown,
  context?: Record<string, unknown>
): void {
  const tail =
    error === undefined
      ? ''
      : `\n${error instanceof Error ? error.stack ?? error.message : String(error)}`;
  getOutputChannel().error(`${message}${stringifyContext(context)}${tail}`);
}

function stringifyContext(context?: Record<string, unknown>): string {
  if (!context || Object.keys(context).length === 0) {
    return '';
  }
  try {
    return ` | context=${JSON.stringify(context)}`;
  } catch {
    return ' | context=[unserialisable]';
  }
}
