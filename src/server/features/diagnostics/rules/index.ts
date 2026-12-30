/**
 * Central registry for SilverStripe diagnostic rules.
 *
 * Each rule is a stateless object that satisfies {@link DiagnosticRule}
 * — it receives a {@link RuleCollectContext} (source, document, ignore
 * map, workspace snapshot, and the mutable `out` array) and pushes
 * zero or more LSP `Diagnostic`s into `out`.  Rules MUST NOT throw —
 * the runner in `runDiagnostics.ts` catches throws defensively, but
 * a rule that lobs exceptions just produces nothing while logging.
 *
 * Adding a new rule (this is the only source file that changes for new rules):
 *
 *   1. Create `myRule.ts` in this directory.  Define a public diagnostic
 *      code constant (e.g. `CODE_MY_RULE = 'SS_E002'`) and a pure
 *      detector that returns issues without LSP types.  Wrap it in a
 *      `DiagnosticRule` whose `collect()` builds the LSP `Diagnostic`s.
 *
 *   2. Import the rule below and append it to {@link DIAGNOSTIC_RULES}.
 *      Order is meaningful only when a later rule reads upstream
 *      structural assumptions; otherwise every rule is independent.
 *
 *   3. Add its `setting` to `package.json` and `schemas/ssconfig.schema.json`;
 *      a test checks that both list every rule.
 *
 *   4. Add `test/server/diagnostics/myRule.test.ts` exercising the
 *      pure detector.  No additional plumbing required.
 *
 * The rules currently ship are:
 *
 *   • {@link unclosedBlockRule}    — SS_E001, unclosed/orphan blocks.
 *   • {@link missingDollarRule}    — SS_W001, missing `$` prefix.
 *   • {@link unresolvedIncludeRule}— SS_W002, unresolved `<% include … %>`.
 *   • {@link backslashRule}        — SS_W003, backslash that will be removed.
 *   • {@link riskyOutputRule}      — SS_W004, text printed without the right escaping.
 *   • {@link missingTranslationRule} — SS_W005, translation key with nothing to show.
 *   • {@link unusedArgumentRule} — SS_W006, include argument that is never read.
 *   • {@link missingTemplateRule} — SS_W007, PHP renders a template that isn't there.
 *   • {@link htmlCommentRule}      — SS_H001, HTML comment hint.
 *   • {@link unknownVariableRule}  — SS_H002, name the class does not have.
 */

import { backslashRule } from './backslashRule';
import { missingDollarRule } from './missingDollarRule';
import { missingTemplateRule } from './missingTemplateRule';
import { missingTranslationRule } from './missingTranslationRule';
import { riskyOutputRule } from './riskyOutputRule';
import { unclosedBlockRule } from './unclosedBlockRule';
import { unknownVariableRule } from './unknownVariableRule';
import { unusedArgumentRule } from './unusedArgumentRule';
import { unresolvedIncludeRule } from './unresolvedIncludeRule';
import { htmlCommentRule } from './htmlCommentRule';
import type { DiagnosticRule } from './types';

/** Every rule, in the order they run. */
export const DIAGNOSTIC_RULES: ReadonlyArray<DiagnosticRule> = [
  unclosedBlockRule,
  missingDollarRule,
  unresolvedIncludeRule,
  backslashRule,
  riskyOutputRule,
  missingTranslationRule,
  unusedArgumentRule,
  missingTemplateRule,
  htmlCommentRule,
  unknownVariableRule,
];
