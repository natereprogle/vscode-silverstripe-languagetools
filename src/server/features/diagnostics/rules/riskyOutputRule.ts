/**
 * riskyOutputRule.ts  —  SS_W004
 *
 * Warns when a text field reaches the page without the escaping its place
 * needs:
 *
 *  - `$Title.RAW` prints plain text as HTML, so anything typed into the field,
 *    including `<script>`, runs.
 *  - `$Title` in a `<script>` is escaped for HTML, not for JavaScript.  `&`
 *    becomes `&amp;`, and a line break, a backslash or a backtick can end the
 *    string.
 *
 * Only database fields are checked.  A method that returns HTML on purpose
 * looks the same as one that returns text.
 */

import { DIAGNOSTIC_SOURCE } from '../../../../shared/constants';
import { lineAtOffset } from '../../../util/offset';
import { scanHtml } from '../../formatter/htmlTokens';
import type { PhpIndex } from '../../indexer/phpIndex';
import type { ScopedLookup } from '../../template/scopedLookups';
import type { TemplateModel, Type } from '../../template/templateModel';
import { emptyIgnoreMap, isIgnored, type IgnoreMap } from './ignoreDirectives';
import type { DiagnosticRule } from './types';

export const CODE_RISKY_OUTPUT = 'SS_W004';

export interface RiskyOutputIssue {
  /** The whole lookup, from its `$`. */
  start: number;
  end: number;
  text: string;
  kind: 'raw' | 'script';
  fix: { start: number; end: number; newText: string };
}

/** Escaping for the wrong place, which `.JS` should replace, not follow. */
const ESCAPES = /^(?:RAW|XML|HTML|ATT|HTMLATT|CDATA)$/;

/** Methods on a text field that still return text needing the same escaping. */
const STILL_TEXT = new Set([
  'RAW', 'XML', 'HTML', 'ATT', 'HTMLATT', 'CDATA', 'forTemplate', 'Plain', 'LowerCase', 'UpperCase',
  'LimitCharacters', 'LimitCharactersToClosestWord', 'LimitWordCount', 'LimitSentences', 'FirstSentence',
  'FirstParagraph', 'Summary', 'BigSummary', 'ContextSummary', 'AbsoluteLinks',
]);

export function detectRiskyOutput(
  source: string,
  lookups: readonly ScopedLookup[],
  model: TemplateModel,
  php: PhpIndex,
  ignoreMap: IgnoreMap = emptyIgnoreMap()
): RiskyOutputIssue[] {
  const scripts = scriptBodies(source);
  const issues: RiskyOutputIssue[] = [];
  let printedUntil = 0;
  for (const { segments, scopes, start, end, tag } of lookups) {
    // Tags decide what to show; they don't print.  Nor do method arguments.
    if (tag || start < printedUntil) {
      continue;
    }
    printedUntil = end;
    const field = segments.findIndex((_, i) => {
      const resolved = model.resolve(scopes, segments.slice(0, i + 1));
      return resolved?.member?.kind === 'db' && textKind(resolved.type, php) !== null;
    });
    if (field === -1 || !segments.slice(field + 1).every((s) => STILL_TEXT.has(s.name))) {
      continue;
    }
    const kind = textKind(model.resolve(scopes, segments.slice(0, field + 1))!.type, php);
    const last = segments[segments.length - 1];
    const isRaw = last.name === 'RAW';
    const inScript = scripts.some((s) => start >= s.start && start < s.end);
    if ((!inScript && !(isRaw && kind === 'plain')) || isIgnored(lineAtOffset(source, start), ignoreMap)) {
      continue;
    }
    issues.push({
      start: start - 1,
      end,
      text: source.slice(start - 1, end),
      kind: inScript ? 'script' : 'raw',
      fix: inScript
        ? segments.length > field + 1 && ESCAPES.test(last.name)
          ? { start: last.start, end: last.end, newText: 'JS' }
          : { start: end, end, newText: '.JS' }
        : { start: last.start - 1, end: last.end, newText: '' },
    });
  }
  return issues;
}

/** Null for fields that can't hold free text, such as numbers, dates and enums, or that are only inferred. */
function textKind({ classes, list, isInferred }: Type, php: PhpIndex): 'plain' | 'html' | null {
  if (list || isInferred || classes.length !== 1) {
    return null;
  }
  const names = [classes[0], ...php.ancestry(classes[0]).map((c) => c.fqcn)].map((c) =>
    c.slice(c.lastIndexOf('\\') + 1)
  );
  if (names.some((n) => /^DB(?:HTMLText|HTMLVarchar)$/.test(n))) {
    return 'html';
  }
  return names.some((n) => /^DB(?:Varchar|Text)$/.test(n)) && !names.includes('DBEnum') ? 'plain' : null;
}

/** Bodies of `<script>` elements that hold JavaScript, not JSON or templates. */
function scriptBodies(source: string): { start: number; end: number }[] {
  const tokens = scanHtml(source);
  return tokens.filter((token, i) => {
    if (token.kind !== 'raw' || token.name !== 'script') {
      return false;
    }
    const open = source.slice(tokens[i - 1].start, tokens[i - 1].end);
    const type = /\stype\s*=\s*["']?([^"'\s>]*)/i.exec(open)?.[1] ?? '';
    return type === '' || /^module$|javascript$/i.test(type);
  });
}

export const riskyOutputRule: DiagnosticRule = {
  code: CODE_RISKY_OUTPUT,
  setting: 'riskyOutput',
  defaultLevel: 'warning',
  collect({ source, document, ignoreMap, out, project, lookups }) {
    for (const { start, end, text, kind } of detectRiskyOutput(source, lookups(), project.model, project.php, ignoreMap)) {
      out.push({
        range: { start: document.positionAt(start), end: document.positionAt(end) },
        message:
          kind === 'raw'
            ? `"${text}" prints plain text without escaping it. Any HTML or script typed into the field will run. ` +
              'Remove ".RAW" unless the field is meant to hold HTML.'
            : `"${text}" is not escaped for JavaScript, so quotes, line breaks or backslashes in the field can ` +
              'break the script or change what it does. End it with ".JS", inside quotes.',
        code: CODE_RISKY_OUTPUT,
        source: DIAGNOSTIC_SOURCE,
      });
    }
  },
};
