/**
 * diagnosticsProvider.ts
 *
 * Provides diagnostic warnings and errors for SilverStripe `.ss` template files.
 *
 * Diagnostics raised:
 *
 *   ERROR  — SS_E001: Unclosed block tag (`<% if %>` without `<% end_if %>`, etc.)
 *   WARNING — SS_W001: Variable used without `$` prefix inside a tag context
 *             (e.g. `{VariableName}` instead of `{$VariableName}`)
 *   WARNING — SS_W002: `<% include TemplateName %>` cannot be resolved to an existing .ss file
 *   HINT   — SS_H001: HTML comment (`<!-- … -->`) should be replaced with a
 *             SilverStripe template comment (`<%-- … --%>`) to avoid leaking
 *             comment text into the rendered HTML output.
 *
 * Ignore directives (placed in template comments):
 *
 *   <%-- silverstripe-ignore file --%>           (on line 1)  — suppress all diagnostics in the file
 *   <%-- silverstripe-ignore next-line --%>      — suppress diagnostics on the following line
 *   <%-- silverstripe-ignore disable --%>        — suppress diagnostics from this line downward
 *   <%-- silverstripe-ignore enable --%>         — re-enable diagnostics suppressed by `disable`
 *
 * Quick fixes offered:
 *
 *   • Add `$` prefix to a bare variable name (SS_W001)
 *   • Replace HTML comment with SilverStripe template comment (SS_H001)
 *   • Insert `<%-- silverstripe-ignore next-line --%>` above the problem line
 *   • Insert `<%-- silverstripe-ignore disable/enable --%>` around a selection
 *   • Insert `<%-- silverstripe-ignore file --%>` on line 1
 */

import * as vscode from 'vscode';
import { DIAGNOSTIC_RULES } from './rules';
import {
  buildIgnoreMapForDocument,
  buildIgnoreMapFromSource,
  isIgnored,
  type IgnoreMap,
} from './rules/ignoreDirectives';
import { CODE_MISSING_DOLLAR, detectBareVariables, type BareVariableIssue } from './rules/missingDollarRule';
import { detectUnclosedBlocks, type BlockIssue } from './rules/unclosedBlockRule';
import {
  detectUnresolvedIncludes,
  buildIncludeCandidatePaths,
  canResolveInclude,
  type UnresolvedIncludeIssue,
} from './rules/unresolvedIncludeRule';
import { CODE_HTML_COMMENT, detectHtmlComments, type HtmlCommentIssue } from './rules/htmlCommentRule';
import { DIAGNOSTIC_SOURCE } from './rules/types';
import { logDebug, logError } from '../logger';

export type { IgnoreMap, BlockIssue, BareVariableIssue, UnresolvedIncludeIssue, HtmlCommentIssue };
export {
  buildIgnoreMapFromSource,
  isIgnored,
  detectUnclosedBlocks,
  detectBareVariables,
  detectUnresolvedIncludes,
  buildIncludeCandidatePaths,
  canResolveInclude,
  detectHtmlComments,
};

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Register the diagnostics provider for `silverstripe` documents.
 *
 * @param context - The VS Code extension context.
 */
export function registerDiagnosticsSupport(context: vscode.ExtensionContext): void {
  const collection = vscode.languages.createDiagnosticCollection(DIAGNOSTIC_SOURCE);
  context.subscriptions.push(collection);

  // Analyse currently open `.ss` documents immediately.
  vscode.workspace.textDocuments.forEach((doc) => {
    if (doc.languageId === 'silverstripe') {
      updateDiagnostics(doc, collection);
    }
  });

  // Update diagnostics when a document is opened or its content changes.
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (doc.languageId === 'silverstripe') {
        updateDiagnostics(doc, collection);
      }
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === 'silverstripe') {
        updateDiagnostics(event.document, collection);
      }
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      collection.delete(doc.uri);
    })
  );

  // Register the code-action provider for quick fixes.
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider(
      { language: 'silverstripe' },
      new SilverStripeQuickFixProvider(),
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
    )
  );
}

// ─── Diagnostics computation ──────────────────────────────────────────────────

function updateDiagnostics(
  document: vscode.TextDocument,
  collection: vscode.DiagnosticCollection
): void {
  const source = document.getText();
  const ignoreMap = buildIgnoreMapForDocument(source, document);
  const diagnostics: vscode.Diagnostic[] = [];
  logDebug('Updating diagnostics for SilverStripe document.', {
    filePath: document.uri.fsPath,
    ruleCount: DIAGNOSTIC_RULES.length,
  });

  for (const rule of DIAGNOSTIC_RULES) {
    try {
      rule.collect({ source, document, ignoreMap, out: diagnostics });
    } catch (error) {
      logError('Diagnostic rule failed.', error, {
        ruleCode: rule.code,
        filePath: document.uri.fsPath,
      });
    }
  }

  collection.set(document.uri, diagnostics);
  logDebug('Diagnostics update completed.', {
    filePath: document.uri.fsPath,
    diagnosticCount: diagnostics.length,
  });
}

// ─── Quick-fix provider ───────────────────────────────────────────────────────

class SilverStripeQuickFixProvider implements vscode.CodeActionProvider {
  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    let addedReplaceAllHtmlCommentsFix = false;

    for (const diag of context.diagnostics) {
      if (diag.source !== DIAGNOSTIC_SOURCE) {
        continue;
      }

      // ── Fix: add `$` prefix (SS_W001) ──────────────────────────────────────
      if (diag.code === CODE_MISSING_DOLLAR) {
        const fix = new vscode.CodeAction(
          `Add "$" prefix`,
          vscode.CodeActionKind.QuickFix
        );
        fix.edit = new vscode.WorkspaceEdit();
        // Insert `$` at the start of the variable name (start of the range).
        fix.edit.insert(document.uri, diag.range.start, '$');
        fix.diagnostics = [diag];
        fix.isPreferred = true;
        actions.push(fix);
      }

      // ── Fix: convert HTML comment to SS template comment (SS_H001) ──────────
      if (diag.code === CODE_HTML_COMMENT) {
        const replaceCurrent = new vscode.CodeAction(
          'Replace HTML comments: this instance',
          vscode.CodeActionKind.QuickFix
        );
        replaceCurrent.edit = new vscode.WorkspaceEdit();
        replaceCurrent.edit.replace(
          document.uri,
          diag.range,
          toTemplateComment(document.getText(diag.range))
        );
        replaceCurrent.diagnostics = [diag];
        replaceCurrent.isPreferred = true;
        actions.push(replaceCurrent);

        if (!addedReplaceAllHtmlCommentsFix) {
          const replaceAll = buildReplaceAllHtmlCommentsAction(document, diag);
          if (replaceAll) {
            actions.push(replaceAll);
            addedReplaceAllHtmlCommentsFix = true;
          }
        }
      }

      // ── Fix: ignore next line ───────────────────────────────────────────────
      const lineNum = diag.range.start.line;
      const lineStart = new vscode.Position(lineNum, 0);
      const indent = getLineIndent(document, lineNum);

      const ignoreNext = new vscode.CodeAction(
        'Suppress: add ignore comment for this line',
        vscode.CodeActionKind.QuickFix
      );
      ignoreNext.edit = new vscode.WorkspaceEdit();
      ignoreNext.edit.insert(
        document.uri,
        lineStart,
        `${indent}<%-- silverstripe-ignore next-line --%>\n`
      );
      ignoreNext.diagnostics = [diag];
      actions.push(ignoreNext);
    }

    // ── Fix: suppress selection with disable/enable block ──────────────────
    if (range instanceof vscode.Selection && !range.isEmpty) {
      const disableRange = buildDisableEnableAction(document, range);
      if (disableRange) {
        actions.push(disableRange);
      }
    }

    // ── Fix: ignore entire file ─────────────────────────────────────────────
    if (context.diagnostics.some((d) => d.source === DIAGNOSTIC_SOURCE)) {
      const ignoreFile = new vscode.CodeAction(
        'Suppress: disable all diagnostics in this file',
        vscode.CodeActionKind.QuickFix
      );
      ignoreFile.edit = new vscode.WorkspaceEdit();
      ignoreFile.edit.insert(
        document.uri,
        new vscode.Position(0, 0),
        '<%-- silverstripe-ignore file --%>\n'
      );
      actions.push(ignoreFile);
    }

    return actions;
  }
}

/** Convert one HTML comment into a SilverStripe template comment. */
function toTemplateComment(commentText: string): string {
  const converted = commentText
    .replace(/^<!--/, '<%--')
    .replace(/-->$/, '--%>');
  if (converted !== commentText) {
    return converted;
  }
  // Defensive fallback when delimiters are not at string boundaries.
  return commentText.replace('<!--', '<%--').replace('-->', '--%>');
}

/** Build a quick fix that converts all HTML comments in the active file. */
function buildReplaceAllHtmlCommentsAction(
  document: vscode.TextDocument,
  anchorDiagnostic: vscode.Diagnostic
): vscode.CodeAction | null {
  const source = document.getText();
  const issues = detectHtmlComments(source);
  if (issues.length === 0) {
    return null;
  }

  const action = new vscode.CodeAction(
    'Replace HTML comments: all instances in file',
    vscode.CodeActionKind.QuickFix
  );
  action.edit = new vscode.WorkspaceEdit();

  for (const issue of issues) {
    const start = document.positionAt(issue.offset);
    const end = document.positionAt(issue.offset + issue.length);
    const range = new vscode.Range(start, end);
    action.edit.replace(document.uri, range, toTemplateComment(document.getText(range)));
  }

  action.diagnostics = [anchorDiagnostic];
  return action;
}

/**
 * Build a quick-fix that wraps the selected range with
 * `disable` / `enable` ignore comments.
 */
function buildDisableEnableAction(
  document: vscode.TextDocument,
  selection: vscode.Selection
): vscode.CodeAction | null {
  const startLine = selection.start.line;
  const endLine = selection.end.line;
  const indent = getLineIndent(document, startLine);

  const action = new vscode.CodeAction(
    'Suppress: wrap selection with disable/enable comments',
    vscode.CodeActionKind.QuickFix
  );
  action.edit = new vscode.WorkspaceEdit();

  // Insert `disable` comment before the first selected line.
  action.edit.insert(
    document.uri,
    new vscode.Position(startLine, 0),
    `${indent}<%-- silverstripe-ignore disable --%>\n`
  );

  // Insert `enable` comment after the last selected line.
  const afterEnd = new vscode.Position(endLine + 1, 0);
  action.edit.insert(
    document.uri,
    afterEnd,
    `${indent}<%-- silverstripe-ignore enable --%>\n`
  );

  return action;
}

/** Return the leading whitespace of the given line. */
function getLineIndent(document: vscode.TextDocument, lineNum: number): string {
  const text = document.lineAt(lineNum).text;
  const match = /^(\s*)/.exec(text);
  return match ? match[1] : '';
}
