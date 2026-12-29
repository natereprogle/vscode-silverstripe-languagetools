/**
 * offset.ts
 *
 * Tiny helpers for translating between absolute character offsets and 0-based
 * `(line, character)` positions inside a raw source string.  Pure utilities,
 * no LSP dependency.
 *
 * These are used by rules and resolvers that work directly on raw text
 * (without a `TextDocument` instance to ask).  When you already have a
 * `TextDocument`, prefer `document.positionAt()` / `document.offsetAt()`
 * which handle CRLF and unicode the same way.
 */

/** 0-based line number for a character offset (counts `\n` only). */
export function lineAtOffset(source: string, offset: number): number {
  let line = 0;
  const limit = Math.min(offset, source.length);
  for (let i = 0; i < limit; i++) {
    if (source[i] === '\n') {
      line += 1;
    }
  }
  return line;
}

export interface LineAndChar {
  line: number;
  character: number;
}

/** Combined helper — preferred when callers want both fields. */
export function positionAt(source: string, offset: number): LineAndChar {
  const safe = Math.min(Math.max(0, offset), source.length);
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < safe; i++) {
    if (source[i] === '\n') {
      line += 1;
      lineStart = i + 1;
    }
  }
  return { line, character: safe - lineStart };
}
