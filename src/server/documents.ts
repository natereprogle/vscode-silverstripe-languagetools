/**
 * documents.ts
 *
 * Single `TextDocuments<TextDocument>` manager shared by every handler.
 *
 * The `vscode-languageserver` textdocument library keeps in-memory
 * copies of every open document and transparently applies LSP
 * `didChange` deltas.  Handlers call `documents.get(uri)` and treat the
 * returned `TextDocument` as authoritative — they never deal with the
 * raw `didOpen` / `didChange` notifications themselves.
 *
 * The manager is wired up against the connection by calling
 * `documents.listen(connection)` once in `server.ts`.  Lifecycle events
 * (`onDidChangeContent`, `onDidClose`, `onDidSave`) are also registered
 * there.
 */

import { TextDocuments } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';

export const documents = new TextDocuments<TextDocument>(TextDocument);
