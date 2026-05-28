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

export interface IgnoreMap {
  /** When `true`, every diagnostic in the file is suppressed. */
  fileIgnore: boolean;
  /** 0-based line numbers suppressed by `next-line` directives. */
  nextLineIgnores: Set<number>;
  /** Sorted `[startLine, endLine]` pairs (both inclusive, 0-based). */
  disableRanges: [number, number][];
}

const IGNORE_DIRECTIVE_RE =
  /<%--\s*silverstripe-ignore\s+(file|next-line|disable|enable)\s*--%>/g;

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

  if (disableStart !== null) {
    map.disableRanges.push([disableStart, Math.max(0, lineCount - 1)]);
  }

  return map;
}

/**
 * Build the ignore map using a live `TextDocument` for offset → line.  Use
 * this from rule implementations.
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

/** Pure variant for tests and non-LSP callers. */
export function buildIgnoreMapFromSource(source: string): IgnoreMap {
  const lineCount = source.split('\n').length;
  return buildIgnoreMapCore(source, (offset) => lineAtOffset(source, offset), lineCount);
}

export function isIgnored(line: number, map: IgnoreMap): boolean {
  if (map.fileIgnore) {
    return true;
  }
  if (map.nextLineIgnores.has(line)) {
    return true;
  }
  for (const [start, end] of map.disableRanges) {
    if (line >= start && line <= end) {
      return true;
    }
  }
  return false;
}

/** Convenience helper for tests that need a no-op map. */
export function emptyIgnoreMap(): IgnoreMap {
  return { fileIgnore: false, nextLineIgnores: new Set(), disableRanges: [] };
}
