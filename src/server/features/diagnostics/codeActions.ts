/**
 * codeActions.ts
 *
 * Builds quick-fix `CodeAction`s for SilverStripe diagnostics.
 *
 *  - SS_W001 (missing $) → "Add `$` prefix" (this + all)
 *  - SS_W003 (backslash) → "Escape backslashes" (this + all)
 *  - SS_H001 (HTML comment) → "Replace with `<%-- … --%>`" (this + all)
 *  - Any SS diagnostic    → "Add `silverstripe-ignore` directive" variants
 */

import {
  CodeAction,
  CodeActionKind,
  type CodeActionParams,
  type Diagnostic,
  type WorkspaceEdit,
  type TextEdit,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { CODE_BACKSLASH, detectBackslashes } from './rules/backslashRule';
import { buildIgnoreMapForDocument } from './rules/ignoreDirectives';
import { CODE_MISSING_DOLLAR, detectBareVariables } from './rules/missingDollarRule';
import {
  CODE_HTML_COMMENT,
  detectHtmlComments,
} from './rules/htmlCommentRule';
import { DIAGNOSTIC_SOURCE } from '../../../shared/constants';

export function buildCodeActions(
  params: CodeActionParams,
  document: TextDocument
): CodeAction[] {
  const actions: CodeAction[] = [];
  const seenHtmlAll = { added: false };
  let seenDollarAll = false;
  let seenBackslashAll = false;
  const allDiags: Diagnostic[] = params.context.diagnostics.filter(
    (d) => d.source === DIAGNOSTIC_SOURCE
  );

  for (const diag of allDiags) {
    if (diag.code === CODE_MISSING_DOLLAR) {
      actions.push(addDollarPrefix(document, diag));
      const all = seenDollarAll ? null : addDollarPrefixAll(document, diag);
      if (all) {
        actions.push(all);
        seenDollarAll = true;
      }
    }
    if (diag.code === CODE_BACKSLASH) {
      actions.push(...escapeBackslashes(document, diag, !seenBackslashAll));
      seenBackslashAll = true;
    }
    if (diag.code === CODE_HTML_COMMENT) {
      actions.push(replaceHtmlCommentSingle(document, diag));
      if (!seenHtmlAll.added) {
        const all = replaceHtmlCommentsAll(document, diag);
        if (all) {
          actions.push(all);
          seenHtmlAll.added = true;
        }
      }
    }
    actions.push(insertIgnoreNextLine(document, diag));
  }

  if (allDiags.length > 0) {
    actions.push(insertIgnoreFile(document, allDiags[0]));
  }

  // Disable/enable wrapping is offered when the user has a multi-line
  // selection (we approximate by checking the action range's line span).
  if (params.range.start.line !== params.range.end.line) {
    actions.push(wrapWithDisableEnable(document, params, allDiags[0]));
  }

  return actions;
}

/* ── individual fixes ────────────────────────────────────────────────────── */

function addDollarPrefix(document: TextDocument, diag: Diagnostic): CodeAction {
  const edit: WorkspaceEdit = {
    changes: { [document.uri]: [{ range: { start: diag.range.start, end: diag.range.start }, newText: '$' }] },
  };
  return {
    title: 'Add "$" prefix',
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    isPreferred: true,
    edit,
  };
}

/** Offered only when there is more than one; suppressed lines stay as they are. */
function addDollarPrefixAll(document: TextDocument, diag: Diagnostic): CodeAction | null {
  const source = document.getText();
  const issues = detectBareVariables(source, buildIgnoreMapForDocument(source, document));
  if (issues.length < 2) {
    return null;
  }
  const edits: TextEdit[] = issues.map(({ offset }) => {
    const position = document.positionAt(offset);
    return { range: { start: position, end: position }, newText: '$' };
  });
  return {
    title: 'Add "$" prefix: all instances in file',
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    edit: { changes: { [document.uri]: edits } },
  };
}

function escapeBackslashes(document: TextDocument, diag: Diagnostic, offerAll: boolean): CodeAction[] {
  const source = document.getText();
  const issues = detectBackslashes(source, buildIgnoreMapForDocument(source, document));
  const start = document.offsetAt(diag.range.start);
  const fix = (title: string, offsets: number[]): CodeAction => ({
    title,
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    edit: {
      changes: {
        [document.uri]: offsets.map((offset) => {
          const position = document.positionAt(offset);
          return { range: { start: position, end: position }, newText: '\\' };
        }),
      },
    },
  });

  const actions: CodeAction[] = [];
  const issue = issues.find((i) => i.start === start);
  if (issue) {
    actions.push({ ...fix('Escape backslashes: this instance', issue.offsets), isPreferred: true });
  }
  if (offerAll && issues.length > 1) {
    actions.push(fix('Escape backslashes: all instances in file', issues.flatMap((i) => i.offsets)));
  }
  return actions;
}

function replaceHtmlCommentSingle(
  document: TextDocument,
  diag: Diagnostic
): CodeAction {
  const text = document.getText(diag.range);
  const replacement = toTemplateComment(text);
  const edit: WorkspaceEdit = {
    changes: { [document.uri]: [{ range: diag.range, newText: replacement }] },
  };
  return {
    title: 'Replace HTML comments: this instance',
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    isPreferred: true,
    edit,
  };
}

function replaceHtmlCommentsAll(
  document: TextDocument,
  diag: Diagnostic
): CodeAction | null {
  const source = document.getText();
  const issues = detectHtmlComments(source, buildIgnoreMapForDocument(source, document));
  if (issues.length === 0) {
    return null;
  }
  const edits: TextEdit[] = issues.map((issue) => ({
    range: {
      start: document.positionAt(issue.offset),
      end: document.positionAt(issue.offset + issue.length),
    },
    newText: toTemplateComment(
      document.getText({
        start: document.positionAt(issue.offset),
        end: document.positionAt(issue.offset + issue.length),
      })
    ),
  }));
  return {
    title: 'Replace HTML comments: all instances in file',
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    edit: { changes: { [document.uri]: edits } },
  };
}

function insertIgnoreNextLine(
  document: TextDocument,
  diag: Diagnostic
): CodeAction {
  const lineNum = diag.range.start.line;
  const indent = getLineIndent(document, lineNum);
  const edit: WorkspaceEdit = {
    changes: {
      [document.uri]: [
        {
          range: {
            start: { line: lineNum, character: 0 },
            end: { line: lineNum, character: 0 },
          },
          newText: `${indent}<%-- silverstripe-ignore next-line --%>\n`,
        },
      ],
    },
  };
  return {
    title: 'Suppress: add ignore comment for this line',
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    edit,
  };
}

function insertIgnoreFile(document: TextDocument, diag: Diagnostic): CodeAction {
  const edit: WorkspaceEdit = {
    changes: {
      [document.uri]: [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 0 },
          },
          newText: '<%-- silverstripe-ignore file --%>\n',
        },
      ],
    },
  };
  return {
    title: 'Suppress: disable all diagnostics in this file',
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    edit,
  };
}

function wrapWithDisableEnable(
  document: TextDocument,
  params: CodeActionParams,
  diag: Diagnostic | undefined
): CodeAction {
  const startLine = params.range.start.line;
  const endLine = params.range.end.line;
  const indent = getLineIndent(document, startLine);

  // A last line without a line break needs one before the closing comment.
  const enable = `${indent}<%-- silverstripe-ignore enable --%>\n`;
  const isLastLine = endLine + 1 >= document.lineCount;

  const edits: TextEdit[] = [
    {
      range: { start: { line: startLine, character: 0 }, end: { line: startLine, character: 0 } },
      newText: `${indent}<%-- silverstripe-ignore disable --%>\n`,
    },
    {
      range: { start: { line: endLine + 1, character: 0 }, end: { line: endLine + 1, character: 0 } },
      newText: isLastLine ? `\n${enable}` : enable,
    },
  ];

  return {
    title: 'Suppress: wrap selection with disable/enable comments',
    kind: CodeActionKind.QuickFix,
    diagnostics: diag ? [diag] : [],
    edit: { changes: { [document.uri]: edits } },
  };
}

/* ── helpers ─────────────────────────────────────────────────────────────── */

function getLineIndent(document: TextDocument, lineNum: number): string {
  const text = document.getText({
    start: { line: lineNum, character: 0 },
    end: { line: lineNum + 1, character: 0 },
  });
  return /^[ \t]*/.exec(text)![0];
}

/** Template comments can't be nested, so any inside lose their own markers. */
function toTemplateComment(comment: string): string {
  const text = comment.slice('<!--'.length, -'-->'.length).replace(/<%--|--%>/g, '');
  return `<%--${text}--%>`;
}
