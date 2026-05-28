/**
 * completion.ts
 *
 * Provide SilverStripe keyword completion when the cursor is inside a
 * `<% … %>` block.  Pure logic that returns LSP `CompletionItem`s.
 */

import {
  CompletionItemKind,
  InsertTextFormat,
  type CompletionItem,
  type CompletionList,
  type Position,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { SILVERSTRIPE_TAG_DEFINITIONS } from './keywords';
import { getSilverStripeBlockPrefix } from '../../util/embeddedRegions';

export function provideSilverStripeCompletions(
  document: TextDocument,
  position: Position
): CompletionList | null {
  const source = document.getText();
  const offset = document.offsetAt(position);
  const blockPrefix = getSilverStripeBlockPrefix(source, offset);
  if (!blockPrefix || blockPrefix.startsWith('<%--')) {
    return null;
  }

  const replacementRange = getReplacementRange(source, document, position, offset);

  const items: CompletionItem[] = [];
  for (const def of SILVERSTRIPE_TAG_DEFINITIONS) {
    if (typeof def.snippet !== 'string' || typeof def.sortText !== 'string') {
      continue;
    }
    const needsLeadingSpace = needsSpaceBefore(source, document.offsetAt(replacementRange.start));
    const insertText = `${needsLeadingSpace ? ' ' : ''}${def.snippet}`;
    items.push({
      label: def.keyword,
      kind: CompletionItemKind.Snippet,
      detail: def.detail,
      documentation: { kind: 'markdown', value: def.documentation },
      insertText,
      insertTextFormat: InsertTextFormat.Snippet,
      textEdit: { range: replacementRange, newText: insertText },
      sortText: def.sortText,
      filterText: def.keyword.replace(/\s+/g, '_'),
      preselect: def.sortText === '00-if',
    });
  }

  return { isIncomplete: false, items };
}

function needsSpaceBefore(source: string, offset: number): boolean {
  if (offset <= 0) {
    return false;
  }
  return source.charAt(offset - 1) === '%';
}

function getReplacementRange(
  source: string,
  document: TextDocument,
  position: Position,
  offset: number
): { start: Position; end: Position } {
  // Find the start of the current word (alphanumeric / underscore).
  const lineStart = offset - position.character;
  const linePrefix = source.slice(lineStart, offset);
  const match = /[A-Za-z_][A-Za-z0-9_]*$/.exec(linePrefix);
  const startCharacter = match ? position.character - match[0].length : position.character;
  return {
    start: { line: position.line, character: startCharacter },
    end: position,
  };
}
