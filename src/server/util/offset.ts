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

/** 0-based character offset within the containing line. */
export function columnAtOffset(source: string, offset: number): number {
  const safe = Math.min(offset, source.length);
  let pos = safe - 1;
  while (pos >= 0 && source[pos] !== '\n') {
    pos -= 1;
  }
  return safe - (pos + 1);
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

/** Inverse of {@link positionAt}: `(line, character)` → absolute offset. */
export function offsetAt(source: string, position: LineAndChar): number {
  let line = 0;
  let i = 0;
  while (line < position.line && i < source.length) {
    if (source[i] === '\n') {
      line += 1;
    }
    i += 1;
  }
  return Math.min(i + position.character, source.length);
}
