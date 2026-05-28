/**
 * decideAutoClose.ts
 *
 * Pure decision logic for the auto-close-tag feature.  Given the source
 * text and the offset immediately after the user-typed `>`, decide whether
 * a closing tag (`</div>`, `<% end_if %>`, etc.) should be inserted.
 *
 * The actual snippet insertion stays on the client side (it requires the
 * VS Code editor's `insertSnippet` API), but every decision lives here so
 * tests and other front-ends can exercise the logic without a live editor.
 */

import { VOID_ELEMENTS } from '../../../shared/constants';
import { getLanguageModeAtOffset } from '../../util/embeddedRegions';
import { positionAt } from '../../util/offset';

const SILVERSTRIPE_BLOCK_CLOSERS: Record<string, string> = {
  if: 'end_if',
  with: 'end_with',
  loop: 'end_loop',
  cached: 'end_cached',
  uncached: 'end_uncached',
};

export interface AutoCloseSettings {
  html: boolean;
  silverstripe: boolean;
}

export type AutoCloseSettingMode = 'enabled' | 'disabled' | 'inherit';

const DEFAULT_AUTO_CLOSE_SETTINGS: AutoCloseSettings = {
  html: true,
  silverstripe: true,
};

export interface AutoCloseResult {
  kind: 'html' | 'silverstripe';
  /** Snippet body to insert (e.g. `'$0</div>'` or `'$0<% end_if %>'`). */
  snippet: string;
  /** Line/character at which to insert the snippet (0-based, LSP-style). */
  position: { line: number; character: number };
}

export function getAutoCloseInsertion(
  source: string,
  offset: number,
  settings: AutoCloseSettings = DEFAULT_AUTO_CLOSE_SETTINGS
): AutoCloseResult | undefined {
  const silverstripeKeyword = getTrailingSilverStripeOpener(source, offset);
  if (silverstripeKeyword) {
    if (!settings.silverstripe) {
      return undefined;
    }

    const closer = SILVERSTRIPE_BLOCK_CLOSERS[silverstripeKeyword];
    if (!closer || hasExistingSilverStripeCloser(source, offset, closer)) {
      return undefined;
    }

    return {
      kind: 'silverstripe',
      snippet: `$0<% ${closer} %>`,
      position: positionAt(source, offset),
    };
  }

  const mode = getLanguageModeAtOffset(source, offset);
  if (mode !== 'html' || !settings.html) {
    return undefined;
  }

  const htmlTagName = getTrailingHtmlTagName(source, offset);
  if (
    !htmlTagName ||
    VOID_ELEMENTS.has(htmlTagName) ||
    hasExistingHtmlCloser(source, offset, htmlTagName)
  ) {
    return undefined;
  }

  return {
    kind: 'html',
    snippet: `$0</${htmlTagName}>`,
    position: positionAt(source, offset),
  };
}

export function resolveAutoCloseSetting(
  mode: AutoCloseSettingMode | undefined,
  parentValue: boolean
): boolean {
  switch (mode) {
    case 'enabled':
      return true;
    case 'disabled':
      return false;
    case 'inherit':
    case undefined:
      return parentValue;
  }
}

export function isSelectionAtInsertion(
  currentOffset: number,
  insertionStartOffset: number,
  insertionEndOffset: number
): boolean {
  return (
    currentOffset >= insertionStartOffset && currentOffset <= insertionEndOffset
  );
}

function getTrailingHtmlTagName(
  source: string,
  offset: number
): string | undefined {
  const prefix = source.slice(0, offset);
  const lastLt = prefix.lastIndexOf('<');
  if (lastLt === -1) {
    return undefined;
  }
  const candidate = prefix.slice(lastLt);
  if (
    candidate.startsWith('</') ||
    candidate.startsWith('<!--') ||
    candidate.startsWith('<!') ||
    candidate.startsWith('<?')
  ) {
    return undefined;
  }
  const match = /^<([A-Za-z][\w:-]*)(?:"[^"]*"|'[^']*'|[^"'<>])*?>$/.exec(
    candidate
  );
  if (!match || /\/\s*>$/.test(candidate)) {
    return undefined;
  }
  return match[1].toLowerCase();
}

function getTrailingSilverStripeOpener(
  source: string,
  offset: number
): keyof typeof SILVERSTRIPE_BLOCK_CLOSERS | undefined {
  const prefix = source.slice(0, offset);
  const lastOpen = prefix.lastIndexOf('<%');
  if (lastOpen === -1) {
    return undefined;
  }
  const candidate = prefix.slice(lastOpen);
  const match = /^<%\s*(if|with|loop|cached|uncached)\b[\s\S]*%>$/.exec(candidate);
  return match?.[1] as keyof typeof SILVERSTRIPE_BLOCK_CLOSERS | undefined;
}

function hasExistingHtmlCloser(
  source: string,
  offset: number,
  tagName: string
): boolean {
  const suffix = source.slice(offset);
  return new RegExp(`^\\s*</${escapeRegex(tagName)}\\s*>`, 'i').test(suffix);
}

function hasExistingSilverStripeCloser(
  source: string,
  offset: number,
  closer: string
): boolean {
  const suffix = source.slice(offset);
  return new RegExp(`^\\s*<%\\s*${escapeRegex(closer)}\\b[^%]*%>`).test(suffix);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
