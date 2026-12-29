/**
 * logger.ts (server-side)
 *
 * Structured logger that writes single-line messages to the language
 * server's connection.  The client's `vscode-languageclient` instance
 * surfaces these in the SilverStripe output channel automatically.
 *
 * The connection is set in `server.ts`.  When `setLoggerConnection`
 * has not been called (e.g. inside a unit test) all output falls back to
 * `console.*` so tests still see what happened.
 */

import type { Connection } from 'vscode-languageserver/node';

export type LogContext = Record<string, unknown>;

let connection: Pick<Connection, 'console'> | null = null;

export function setLoggerConnection(conn: Pick<Connection, 'console'>): void {
  connection = conn;
}

function format(message: string, context?: LogContext): string {
  if (!context || Object.keys(context).length === 0) {
    return message;
  }
  try {
    return `${message} | context=${JSON.stringify(context)}`;
  } catch {
    return `${message} | context=[unserialisable]`;
  }
}

export function logInfo(message: string, context?: LogContext): void {
  if (connection) {
    connection.console.info(format(message, context));
  } else {
    console.info(`[silverstripe-lsp] ${format(message, context)}`);
  }
}

export function logError(
  message: string,
  error?: unknown,
  context?: LogContext
): void {
  const main = format(message, context);
  const tail = error === undefined ? '' : `\n${stringifyError(error)}`;
  if (connection) {
    connection.console.error(`${main}${tail}`);
  } else {
    console.error(`[silverstripe-lsp][error] ${main}${tail}`);
  }
}

function stringifyError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  if (typeof error === 'string') {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
