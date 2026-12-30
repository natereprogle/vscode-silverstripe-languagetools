/**
 * codeActions.ts
 *
 * Builds quick-fix `CodeAction`s for SilverStripe diagnostics.
 *
 *  - SS_W001 (missing $) → "Add `$` prefix" (this + all)
 *  - SS_W003 (backslash) → "Escape backslashes" (this + all)
 *  - SS_W002 (missing include) → "Create ...", one for each configured folder
 *  - SS_W004 (risky output) → escape it properly
 *  - SS_H002 (unknown variable) → use the suggested name, or declare it
 *  - SS_W006 (unused argument) → use the suggested name, or remove it
 *  - A selection            → "Extract to include...", "Surround with ..."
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
import { URI } from 'vscode-uri';

import { CODE_BACKSLASH, detectBackslashes } from './rules/backslashRule';
import { buildIgnoreMapForDocument } from './rules/ignoreDirectives';
import { CODE_MISSING_DOLLAR, detectBareVariables } from './rules/missingDollarRule';
import {
  CODE_HTML_COMMENT,
  detectHtmlComments,
} from './rules/htmlCommentRule';
import { CODE_RISKY_OUTPUT, detectRiskyOutput } from './rules/riskyOutputRule';
import { CODE_UNKNOWN_VARIABLE, type UnknownVariableData } from './rules/unknownVariableRule';
import { CODE_UNUSED_ARGUMENT, type UnusedArgumentData } from './rules/unusedArgumentRule';
import { CODE_UNRESOLVED_INCLUDE } from './rules/unresolvedIncludeRule';
import { DIAGNOSTIC_SOURCE } from '../../../shared/constants';
import type { ExtractIncludeSettings } from '../../settings';
import type { Project } from '../indexer/project';
import { getCreateIncludeActions, getExtractAction } from '../refactor/refactorActions';
import { getSurroundActions } from '../refactor/surroundWith';
import { scopedLookups } from '../template/scopedLookups';

/** What the actions need besides the document. */
export interface CodeActionContext {
  project: Project;
  /** Where new includes go and how they are named. */
  extractInclude: ExtractIncludeSettings;
}

/**
 * Everything the lightbulb offers for a range: refactorings of the selection, then fixes
 * for each of our diagnostics there.
 *
 * @param {CodeActionParams} params - The range, and the diagnostics that touch it.
 * @param {TextDocument} document - The document the lightbulb is in.
 * @param {CodeActionContext} context - The project and the settings for new includes.
 * @returns {CodeAction[]} The actions, in the order they are listed.
 */
export function buildCodeActions(
  params: CodeActionParams,
  document: TextDocument,
  { project, extractInclude }: CodeActionContext
): CodeAction[] {
  const filePath = URI.parse(document.uri).fsPath;
  // 1. Refactorings, which depend on the selection and not on any diagnostic.
  const actions: CodeAction[] = [
    ...getExtractAction(document, params, extractInclude),
    ...getSurroundActions(document, params.range),
  ];
  // "All in file" fixes are offered once, however many diagnostics are in range.
  const seenHtmlAll = { added: false };
  let seenDollarAll = false;
  let seenBackslashAll = false;
  // Other extensions report problems here too; only ours can be fixed.
  const allDiags: Diagnostic[] = params.context.diagnostics.filter(
    (d) => d.source === DIAGNOSTIC_SOURCE
  );

  // 2. The fixes for each diagnostic, chosen by its code.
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
    if (diag.code === CODE_UNRESOLVED_INCLUDE) {
      actions.push(...getCreateIncludeActions(document, filePath, diag, project, extractInclude));
    }
    if (diag.code === CODE_RISKY_OUTPUT) {
      actions.push(...escapeOutput(document, filePath, diag, project));
    }
    if (diag.code === CODE_UNKNOWN_VARIABLE) {
      actions.push(...fixUnknownVariable(document, diag));
    }
    if (diag.code === CODE_UNUSED_ARGUMENT) {
      actions.push(...fixUnusedArgument(document, diag));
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
    // Whatever the rule, the line can always be ignored.
    actions.push(insertIgnoreNextLine(document, diag));
  }

  // 3. Ignoring the whole file, offered once.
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

/**
 * Fix for SS_W001: `<% if Foo %>` to `<% if $Foo %>`.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic, which starts at the variable's name.
 * @returns {CodeAction} The action.
 */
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

/**
 * Offered only when there is more than one; suppressed lines stay as they are.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic to attach the action to.
 * @returns {CodeAction | null} The action, or null when there is only one.
 */
function addDollarPrefixAll(document: TextDocument, diag: Diagnostic): CodeAction | null {
  const source = document.getText();
  const issues = detectBareVariables(source, buildIgnoreMapForDocument(source, document));
  if (issues.length < 2) {
    return null;
  }
  // An empty range inserts without replacing anything.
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

/**
 * Detects again rather than reading the diagnostic, which only has the range and not each
 * backslash.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic to fix.
 * @param {boolean} offerAll - Whether to offer fixing the whole file as well.
 * @returns {CodeAction[]} Up to two actions: for this diagnostic, and for the file.
 */
function escapeBackslashes(document: TextDocument, diag: Diagnostic, offerAll: boolean): CodeAction[] {
  const source = document.getText();
  const issues = detectBackslashes(source, buildIgnoreMapForDocument(source, document));
  const start = document.offsetAt(diag.range.start);
  /**
   * Builds an action that puts another backslash before some of them.
   *
   * @param {string} title - What the lightbulb shows.
   * @param {number[]} offsets - The backslashes to double.
   * @returns {CodeAction} The action.
   */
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
  // The issue behind this diagnostic is the one that starts at the same place.
  const issue = issues.find((i) => i.start === start);
  if (issue) {
    actions.push({ ...fix('Escape backslashes: this instance', issue.offsets), isPreferred: true });
  }
  if (offerAll && issues.length > 1) {
    actions.push(fix('Escape backslashes: all instances in file', issues.flatMap((i) => i.offsets)));
  }
  return actions;
}

/**
 * Remove `.RAW`, or add `.JS`, whichever the rule suggests.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {string} filePath - Path of the document, which decides its scope.
 * @param {Diagnostic} diag - The diagnostic to fix.
 * @param {Project} project - The project, to detect the issue again.
 * @returns {CodeAction[]} The action, or nothing when the issue is no longer there.
 */
function escapeOutput(document: TextDocument, filePath: string, diag: Diagnostic, { model, php }: Project): CodeAction[] {
  const source = document.getText();
  const start = document.offsetAt(diag.range.start);
  // Detect again to get the edit, which the diagnostic does not carry.
  const issue = detectRiskyOutput(source, scopedLookups(source, filePath, model), model, php).find((i) => i.start === start);
  if (!issue) {
    return [];
  }
  const { fix, kind } = issue;
  return [
    {
      title: kind === 'raw' ? 'Remove ".RAW"' : 'Escape for JavaScript with ".JS"',
      kind: CodeActionKind.QuickFix,
      diagnostics: [diag],
      isPreferred: true,
      edit: {
        changes: {
          [document.uri]: [
            { range: { start: document.positionAt(fix.start), end: document.positionAt(fix.end) }, newText: fix.newText },
          ],
        },
      },
    },
  ];
}

/**
 * Change to the suggested name, or declare the variable with `@var`.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic to fix, with what the rule found in its
 *   `data`.
 * @returns {CodeAction[]} Up to two actions.
 */
function fixUnknownVariable(document: TextDocument, diag: Diagnostic): CodeAction[] {
  const data = diag.data as UnknownVariableData | undefined;
  if (!data) {
    return [];
  }
  const actions: CodeAction[] = [];
  if (data.suggestion) {
    actions.push(changeTo(document, diag, data.suggestion));
  }
  if (data.canDeclare) {
    // Some comments only count on line 1, so go below any that is there.
    const line = document.getText().startsWith('<%--') && document.lineCount > 1
      ? document.positionAt(document.getText().indexOf('--%>')).line + 1
      : 0;
    const position = { line, character: 0 };
    actions.push({
      title: `Declare "$${data.name}" with @var`,
      kind: CodeActionKind.QuickFix,
      diagnostics: [diag],
      edit: {
        changes: {
          [document.uri]: [{ range: { start: position, end: position }, newText: `<%-- @var $${data.name} --%>\n` }],
        },
      },
    });
  }
  return actions;
}

/**
 * Change to the suggested name, or remove the argument.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic to fix, with what the rule found in its
 *   `data`.
 * @returns {CodeAction[]} One action, or two when there is a suggestion.
 */
function fixUnusedArgument(document: TextDocument, diag: Diagnostic): CodeAction[] {
  const data = diag.data as UnusedArgumentData | undefined;
  if (!data) {
    return [];
  }
  return [
    ...(data.suggestion ? [changeTo(document, diag, data.suggestion)] : []),
    {
      title: `Remove "${data.name}"`,
      kind: CodeActionKind.QuickFix,
      diagnostics: [diag],
      edit: { changes: { [document.uri]: [{ range: data.removal, newText: '' }] } },
    },
  ];
}

/**
 * Replaces the text of a diagnostic with another name.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic, whose range is the name to replace.
 * @param {string} name - The new name.
 * @returns {CodeAction} The action.
 */
function changeTo(document: TextDocument, diag: Diagnostic, name: string): CodeAction {
  return {
    title: `Change to "${name}"`,
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    isPreferred: true,
    edit: { changes: { [document.uri]: [{ range: diag.range, newText: name }] } },
  };
}

/**
 * Fix for SS_H001: turns one HTML comment into a template comment.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic, whose range is the comment.
 * @returns {CodeAction} The action.
 */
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

/**
 * Turns every HTML comment in the file into a template comment, except on lines where
 * the hint is turned off.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic to attach the action to.
 * @returns {CodeAction | null} The action, or null when there are no comments.
 */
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

/**
 * Adds a comment above a diagnostic that suppresses it.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic to suppress.
 * @returns {CodeAction} The action.
 */
function insertIgnoreNextLine(
  document: TextDocument,
  diag: Diagnostic
): CodeAction {
  // The comment gets a line of its own, indented like the line below it.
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

/**
 * Adds the comment that turns off all diagnostics in the file.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {Diagnostic} diag - The diagnostic to attach the action to.
 * @returns {CodeAction} The action.
 */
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

/**
 * Ignore comments above and below the selected lines.
 *
 * @param {TextDocument} document - The document to edit.
 * @param {CodeActionParams} params - The request, for its range.
 * @param {Diagnostic | undefined} diag - A diagnostic to attach the action to, if there
 *   is one.
 * @returns {CodeAction} The action.
 */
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

/**
 * The spaces and tabs at the start of a line.
 *
 * @param {TextDocument} document - The document.
 * @param {number} lineNum - The line, counted from 0.
 * @returns {string} The indentation, which may be empty.
 */
function getLineIndent(document: TextDocument, lineNum: number): string {
  const text = document.getText({
    start: { line: lineNum, character: 0 },
    end: { line: lineNum + 1, character: 0 },
  });
  return /^[ \t]*/.exec(text)![0];
}

/**
 * Template comments can't be nested, so any inside lose their own markers.
 *
 * @param {string} comment - An HTML comment, with its markers.
 * @returns {string} The same text as a template comment.
 */
function toTemplateComment(comment: string): string {
  const text = comment.slice('<!--'.length, -'-->'.length).replace(/<%--|--%>/g, '');
  return `<%--${text}--%>`;
}
