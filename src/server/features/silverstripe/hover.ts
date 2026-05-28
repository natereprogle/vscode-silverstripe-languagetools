/**
 * hover.ts
 *
 * Provide SilverStripe keyword + variable hover content when the cursor is
 * inside a `<% … %>` block.
 */

import type { Hover, Position } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import {
  findSilverStripeTagDefinition,
  isSilverStripeVariableReference,
  type SilverStripeTagDefinition,
} from './keywords';
import { getLanguageModeAtOffset } from '../../util/embeddedRegions';

const SILVERSTRIPE_VARIABLE_RE =
  /\$[A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*(?:\([^)]*\))?))*(?:\([^)]*\))?/g;

const IDENTIFIER_RE = /[A-Za-z_][A-Za-z0-9_]*/g;

export function provideSilverStripeHover(
  document: TextDocument,
  position: Position
): Hover | null {
  const source = document.getText();
  const offset = document.offsetAt(position);
  const mode = getLanguageModeAtOffset(source, offset);
  if (mode !== 'silverstripe') {
    return null;
  }

  const variable = findEnclosingMatch(source, offset, SILVERSTRIPE_VARIABLE_RE);
  if (variable && isSilverStripeVariableReference(variable.text)) {
    return {
      contents: {
        kind: 'markdown',
        value:
          '```silverstripe\n' +
          variable.text +
          '\n```\n\n' +
          'SilverStripe template variable reference. Variables resolve against the current scope and may chain property or method access.',
      },
      range: {
        start: document.positionAt(variable.start),
        end: document.positionAt(variable.end),
      },
    };
  }

  const ident = findEnclosingMatch(source, offset, IDENTIFIER_RE);
  if (!ident) {
    return null;
  }
  const definition = findSilverStripeTagDefinition(ident.text);
  if (!definition) {
    return null;
  }
  return {
    contents: buildTagHover(definition),
    range: {
      start: document.positionAt(ident.start),
      end: document.positionAt(ident.end),
    },
  };
}

function findEnclosingMatch(
  source: string,
  offset: number,
  pattern: RegExp
): { text: string; start: number; end: number } | null {
  pattern.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(source)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (offset >= start && offset <= end) {
      return { text: m[0], start, end };
    }
    if (start > offset) {
      break;
    }
  }
  return null;
}

function buildTagHover(definition: SilverStripeTagDefinition): {
  kind: 'markdown';
  value: string;
} {
  return {
    kind: 'markdown',
    value:
      `**${definition.keyword}**  \n${definition.detail}\n\n` +
      `${definition.documentation}\n`,
  };
}
