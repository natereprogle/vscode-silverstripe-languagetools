/**
 * ignoreDirectives.ts
 *
 * Parses and evaluates SilverStripe diagnostic-suppression directives placed
 * inside template comments.
 *
 * Directive forms (placed inside `<%-- ... --%>`):
 *
 *   <%-- silverstripe-ignore file --%>        (line 0 only)
 *     suppress every diagnostic in the file
 *
 *   <%-- silverstripe-ignore next-line --%>
 *     suppress diagnostics on the immediately following line
 *
 *   <%-- silverstripe-ignore disable --%>
 *     start a suppression block (current line downward)
 *
 *   <%-- silverstripe-ignore enable --%>
 *     end a suppression block opened by `disable`
 */

import type { TextDocument } from 'vscode-languageserver-textdocument';
import { lineAtOffset } from '../../../util/offset';

/** The lines of one file on which diagnostics are suppressed. */
export interface IgnoreMap {
  /** When `true`, every diagnostic in the file is suppressed. */
  fileIgnore: boolean;
  /** 0-based line numbers suppressed by `next-line` directives. */
  nextLineIgnores: Set<number>;
  /** Sorted `[startLine, endLine]` pairs (both inclusive, 0-based). */
  disableRanges: [number, number][];
}

/**
 * A directive in a template comment.  Group 1 is `file`, `next-line`, `disable` or
 * `enable`.
 */
const IGNORE_DIRECTIVE_RE =
  /<%--\s*silverstripe-ignore\s+(file|next-line|disable|enable)\s*--%>/g;

/**
 * Reads the directives in a file from top to bottom.
 *
 * @param {string} source - Text of the file.
 * @param {(offset: number) => number} lineAt - Gives the line of an offset, counted from
 *   0.
 * @param {number} lineCount - Number of lines, for a `disable` that is never ended.
 * @returns {IgnoreMap} The lines to suppress.
 */
function buildIgnoreMapCore(
  source: string,
  lineAt: (offset: number) => number,
  lineCount: number
): IgnoreMap {
  const map: IgnoreMap = {
    fileIgnore: false,
    nextLineIgnores: new Set(),
    disableRanges: [],
  };

  // The regex is shared and remembers its position, so start from the beginning.
  IGNORE_DIRECTIVE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  // Line of the `disable` that is in effect, if any.
  let disableStart: number | null = null;

  while ((match = IGNORE_DIRECTIVE_RE.exec(source)) !== null) {
    const directive = match[1];
    const line = lineAt(match.index);

    // `file` only counts on the first line.  Nothing else matters after it.
    if (directive === 'file' && line === 0) {
      map.fileIgnore = true;
      return map;
    } else if (directive === 'next-line') {
      map.nextLineIgnores.add(line + 1);
    } else if (directive === 'disable') {
      // A second `disable` inside the first changes nothing.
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

  // Without an `enable`, it lasts until the end of the file.
  if (disableStart !== null) {
    map.disableRanges.push([disableStart, Math.max(0, lineCount - 1)]);
  }

  return map;
}

/**
 * Build the ignore map using a live `TextDocument` for offset → line.  Use
 * this from rule implementations.
 *
 * @param {string} source - Text of the document.
 * @param {TextDocument} document - The document, which knows its line starts.
 * @returns {IgnoreMap} The lines to suppress.
 */
export function buildIgnoreMapForDocument(
  source: string,
  document: TextDocument
): IgnoreMap {
  return buildIgnoreMapCore(
    source,
    (offset) => document.positionAt(offset).line,
    document.lineCount
  );
}

/**
 * Pure variant for tests and non-LSP callers.
 *
 * @param {string} source - Text of the file.
 * @returns {IgnoreMap} The lines to suppress.
 */
export function buildIgnoreMapFromSource(source: string): IgnoreMap {
  const lineCount = source.split('\n').length;
  return buildIgnoreMapCore(source, (offset) => lineAtOffset(source, offset), lineCount);
}

/**
 * Whether diagnostics on a line are suppressed.
 *
 * @param {number} line - The line, counted from 0.
 * @param {IgnoreMap} map - The file's directives.
 * @returns {boolean} True when a directive covers the line.
 */
export function isIgnored(line: number, map: IgnoreMap): boolean {
  if (map.fileIgnore) {
    return true;
  }
  if (map.nextLineIgnores.has(line)) {
    return true;
  }
  // Between a `disable` and its `enable`, both lines included.
  for (const [start, end] of map.disableRanges) {
    if (line >= start && line <= end) {
      return true;
    }
  }
  return false;
}

/**
 * Convenience helper for tests that need a no-op map.
 *
 * Also the default for detectors that are called without a map.
 *
 * @returns {IgnoreMap} A new map that suppresses nothing.
 */
export function emptyIgnoreMap(): IgnoreMap {
  return { fileIgnore: false, nextLineIgnores: new Set(), disableRanges: [] };
}
