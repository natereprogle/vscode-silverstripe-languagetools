/**
 * runDiagnostics.ts
 *
 * Runs every registered rule over a document at its configured level.  A rule that throws is logged
 * and skipped, so it cannot hide the results of the others.
 */

import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import { SILVERSTRIPE_LANGUAGE_ID } from '../../../shared/constants';
import { logError } from '../../logger';
import type { DiagnosticLevels } from '../../settings';
import { scopedLookups, type ScopedLookup } from '../template/scopedLookups';
import { DIAGNOSTIC_RULES } from './rules';
import { buildIgnoreMapForDocument } from './rules/ignoreDirectives';
import type { RuleProject } from './rules/types';

/** Level names from the settings, as the numbers that LSP uses. */
const SEVERITIES = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  information: DiagnosticSeverity.Information,
  hint: DiagnosticSeverity.Hint,
};

/**
 * Runs the rules that apply to a document.
 *
 * An exception from a rule is caught and logged, and that rule's results are dropped.
 *
 * @param {TextDocument} document - The template or PHP file to check.
 * @param {RuleProject} project - The indexed project, which some rules look names up in.
 * @param {DiagnosticLevels} levels - Configured level of each rule, by its setting name.
 * @returns {Diagnostic[]} The problems found, each with the severity of its rule's level.
 */
export function runDiagnostics(
  document: TextDocument,
  project: RuleProject,
  levels: DiagnosticLevels = {}
): Diagnostic[] {
  const source = document.getText();
  const ignoreMap = buildIgnoreMapForDocument(source, document);
  // Only worked out when a rule asks for it, and then only once.
  let known: ScopedLookup[] | undefined;
  /**
   * Every variable in the template with its scopes, worked out on first use.
   *
   * @returns {ScopedLookup[]} The same array on every call.
   */
  const lookups = (): ScopedLookup[] =>
    (known ??= scopedLookups(source, URI.parse(document.uri).fsPath, project.model));
  const out: Diagnostic[] = [];
  for (const rule of DIAGNOSTIC_RULES) {
    const level = levels[rule.setting] ?? rule.defaultLevel;
    // Skip rules that are turned off or meant for another language.
    if (level === 'off' || (rule.language ?? SILVERSTRIPE_LANGUAGE_ID) !== document.languageId) {
      continue;
    }
    // Collected separately, so that a rule that fails halfway leaves nothing behind.
    const found: Diagnostic[] = [];
    try {
      rule.collect({ source, document, ignoreMap, out: found, project, lookups });
      out.push(...found.map((d) => ({ ...d, severity: SEVERITIES[level] })));
    } catch (error) {
      logError('Diagnostic rule threw.', error, { ruleCode: rule.code, uri: document.uri });
    }
  }
  return out;
}
