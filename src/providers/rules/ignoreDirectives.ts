/**
 * ignoreDirectives.ts
 *
 * Parses and evaluates SilverStripe diagnostic-suppression directives embedded
 * inside template comments.
 *
 * Supported directive forms (placed inside `<%-- ... --%>` comments):
 *
 *   `<%-- silverstripe-ignore file --%>`           (line 1 only) — suppress all diagnostics in the file
 *   `<%-- silverstripe-ignore next-line --%>`      — suppress diagnostics on the immediately following line
 *   `<%-- silverstripe-ignore disable --%>`        — suppress diagnostics from this line downward
 *   `<%-- silverstripe-ignore enable --%>`         — re-enable diagnostics suppressed by a preceding `disable`
 *
 * The public surface is three functions:
 *   - {@link buildIgnoreMapForDocument}  — VS Code document variant used by the provider
 *   - {@link buildIgnoreMapFromSource}   — pure-source variant used by unit tests
 *   - {@link isIgnored}                  — query function used by individual rules
 */

import * as vscode from 'vscode';

/**
 * The complete suppression state derived from scanning all ignore directives
 * in a single source file.
 */
export interface IgnoreMap {
  /** When `true`, every diagnostic in the file is suppressed regardless of line. */
  fileIgnore: boolean;
  /** Set of 0-based line numbers suppressed by `next-line` directives. */
  nextLineIgnores: Set<number>;
  /**
   * Sorted array of `[startLine, endLine]` (both inclusive, 0-based) ranges
   * suppressed by matching `disable` / `enable` directive pairs.
   * An unclosed `disable` extends to the last line of the file.
   */
  disableRanges: [number, number][];
}

/**
 * Regex that matches a single `silverstripe-ignore` directive inside a
 * template comment.  Group 1 captures the directive keyword:
 * `file`, `next-line`, `disable`, or `enable`.
 */
const IGNORE_DIRECTIVE_RE =
  /<%--\s*silverstripe-ignore\s+(file|next-line|disable|enable)\s*--%>/g;

/**
 * Compute the 0-based line number for a given character offset in `source`.
 *
 * @param source - The full document text.
 * @param offset - The 0-based character offset to resolve.
 * @returns The 0-based line number that contains `offset`.
 */
function lineAtOffset(source: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset; i++) {
    if (source[i] === '\n') { line++; }
  }
  return line;
}

/**
 * Internal core that builds an {@link IgnoreMap} given an abstract
 * `lineAt` resolver.  This lets VS Code and pure-source callers share
 * identical parsing logic.
 *
 * @param source    - The full document text.
 * @param lineAt    - Resolver that maps a character offset to a 0-based line number.
 * @param lineCount - Total number of lines in the document (used to cap open `disable` ranges).
 * @returns The populated {@link IgnoreMap}.
 */
function buildIgnoreMapCore(
  source: string,
  lineAt: (offset: number) => number,
  lineCount: number
): IgnoreMap {
  const map: IgnoreMap = { fileIgnore: false, nextLineIgnores: new Set(), disableRanges: [] };

  IGNORE_DIRECTIVE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let disableStart: number | null = null;

  while ((match = IGNORE_DIRECTIVE_RE.exec(source)) !== null) {
    const directive = match[1];
    const line = lineAt(match.index);

    if (directive === 'file' && line === 0) {
      map.fileIgnore = true;
      return map;
    } else if (directive === 'next-line') {
      map.nextLineIgnores.add(line + 1);
    } else if (directive === 'disable') {
      if (disableStart === null) {
        disableStart = line;
      }
    } else if (directive === 'enable') {
      if (disableStart !== null) {
        map.disableRanges.push([disableStart, line]);
        disableStart = null;
      }
    }
  }

  // An unclosed `disable` suppresses through end-of-file.
  if (disableStart !== null) {
    map.disableRanges.push([disableStart, lineCount - 1]);
  }

  return map;
}

/**
 * Build an {@link IgnoreMap} for a live VS Code document.
 *
 * Uses `document.positionAt()` for accurate offset-to-line resolution,
 * which handles CRLF and other line-ending variations automatically.
 *
 * @param source   - The full document text (obtained via `document.getText()`).
 * @param document - The VS Code document whose ignore directives should be parsed.
 * @returns The populated {@link IgnoreMap} for `document`.
 */
export function buildIgnoreMapForDocument(
  source: string,
  document: vscode.TextDocument
): IgnoreMap {
  return buildIgnoreMapCore(
    source,
    (offset) => document.positionAt(offset).line,
    document.lineCount
  );
}

/**
 * Build an {@link IgnoreMap} from a raw source string without a VS Code
 * document.
 *
 * Line numbers are derived by counting `\n` characters, so this function
 * is suitable for unit tests and other pure-code contexts.
 *
 * @param source - The full template source text.
 * @returns The populated {@link IgnoreMap}.
 */
export function buildIgnoreMapFromSource(source: string): IgnoreMap {
  const lineCount = source.split('\n').length;
  return buildIgnoreMapCore(source, (offset) => lineAtOffset(source, offset), lineCount);
}

/**
 * Test whether a given source line is suppressed by any directive recorded
 * in `map`.
 *
 * @param line - The 0-based line number to test.
 * @param map  - The {@link IgnoreMap} built from the same document.
 * @returns `true` if the line is suppressed and the calling rule should skip it.
 */
export function isIgnored(line: number, map: IgnoreMap): boolean {
  if (map.fileIgnore) { return true; }
  if (map.nextLineIgnores.has(line)) { return true; }
  for (const [start, end] of map.disableRanges) {
    if (line >= start && line <= end) { return true; }
  }
  return false;
}
