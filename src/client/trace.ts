/**
 * trace.ts
 *
 * Applies `silverstripe.trace.server`.  The client library would otherwise only
 * trace when the whole output channel is set to VS Code's Trace level.
 */

import * as vscode from 'vscode';
import { Trace, type LanguageClient } from 'vscode-languageclient/node';

import { getOutputChannel } from './logger';

function traceLevel(): Trace {
  return Trace.fromString(vscode.workspace.getConfiguration('silverstripe').get('trace.server', 'off'));
}

/** The shared output channel, showing traces whenever tracing is on. */
export function createTraceChannel(): vscode.LogOutputChannel {
  return new Proxy(getOutputChannel(), {
    get(channel, property) {
      if (property === 'trace') {
        return (message: string) => channel.info(message);
      }
      const value: unknown = Reflect.get(channel, property, channel);
      return typeof value === 'function' ? value.bind(channel) : value;
    },
  });
}

/** Call once the client has started, as the library sets its own level first. */
export function registerTrace(context: vscode.ExtensionContext, client: LanguageClient): void {
  const apply = (): void => void client.setTrace(traceLevel());
  apply();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(apply),
    getOutputChannel().onDidChangeLogLevel(apply)
  );
}
