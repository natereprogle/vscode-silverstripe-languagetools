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

/** Details added to a message, such as the file it is about. */
export type LogContext = Record<string, unknown>;

/** Where messages go. Null means the console. */
let connection: Pick<Connection, 'console'> | null = null;

/**
 * Sends all further messages to the editor.
 *
 * @param {Pick<Connection, 'console'>} conn - The connection to write to.
 * @returns {void} Nothing.
 */
export function setLoggerConnection(conn: Pick<Connection, 'console'>): void {
  connection = conn;
}

/**
 * Puts a message and its details on one line.
 *
 * @param {string} message - What happened.
 * @param {LogContext} context - Details, if any.
 * @returns {string} The line to log.
 */
function format(message: string, context?: LogContext): string {
  if (!context || Object.keys(context).length === 0) {
    return message;
  }
  // Logging must not fail, even for an object that refers to itself.
  try {
    return `${message} | context=${JSON.stringify(context)}`;
  } catch {
    return `${message} | context=[unserialisable]`;
  }
}

/**
 * Writes a message about the life of the server, such as a finished index.
 *
 * @param {string} message - What happened.
 * @param {LogContext} context - Details, added as JSON.
 * @returns {void} Nothing.
 */
export function logInfo(message: string, context?: LogContext): void {
  if (connection) {
    connection.console.info(format(message, context));
  } else {
    console.info(`[silverstripe-lsp] ${format(message, context)}`);
  }
}

/**
 * Writes a message about a failure.
 *
 * @param {string} message - What failed.
 * @param {unknown} error - What was thrown, written below the message.
 * @param {LogContext} context - Details, added as JSON.
 * @returns {void} Nothing.
 */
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

/**
 * Describes anything that can be thrown, which need not be an `Error`.
 *
 * @param {unknown} error - What was thrown.
 * @returns {string} Its stack if it has one, else the best description there is.
 */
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
