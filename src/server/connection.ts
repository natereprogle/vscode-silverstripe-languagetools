/**
 * connection.ts
 *
 * Owns the single `Connection` instance created with stdio transport.  Other
 * modules import `getConnection()` so we never accidentally create two.
 *
 * The connection is created lazily on first access — that lets unit tests
 * load any server module without spawning a JSON-RPC handler.
 */

import {
  createConnection,
  ProposedFeatures,
  type Connection,
} from 'vscode-languageserver/node';

let connection: Connection | null = null;

export function getConnection(): Connection {
  if (connection === null) {
    connection = createConnection(ProposedFeatures.all);
  }
  return connection;
}
