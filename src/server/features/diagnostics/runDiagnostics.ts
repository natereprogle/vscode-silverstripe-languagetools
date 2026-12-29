/**
 * runDiagnostics.ts
 *
 * Runs every registered rule over a document at its configured level.  A rule that throws is logged
 * and skipped, so it cannot hide the results of the others.
 */

import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { logError } from '../../logger';
import type { DiagnosticLevels } from '../../settings';
import type { TemplateIndex } from '../indexer/templateIndex';
import { DIAGNOSTIC_RULES } from './rules';
import { buildIgnoreMapForDocument } from './rules/ignoreDirectives';

const SEVERITIES = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  information: DiagnosticSeverity.Information,
  hint: DiagnosticSeverity.Hint,
};

export function runDiagnostics(
  document: TextDocument,
  templates: TemplateIndex,
  levels: DiagnosticLevels = {}
): Diagnostic[] {
  const source = document.getText();
  const ignoreMap = buildIgnoreMapForDocument(source, document);
  const out: Diagnostic[] = [];
  for (const rule of DIAGNOSTIC_RULES) {
    const level = levels[rule.setting] ?? rule.defaultLevel;
    if (level === 'off') {
      continue;
    }
    const found: Diagnostic[] = [];
    try {
      rule.collect({ source, document, ignoreMap, out: found, templates });
      out.push(...found.map((d) => ({ ...d, severity: SEVERITIES[level] })));
    } catch (error) {
      logError('Diagnostic rule threw.', error, { ruleCode: rule.code, uri: document.uri });
    }
  }
  return out;
}
