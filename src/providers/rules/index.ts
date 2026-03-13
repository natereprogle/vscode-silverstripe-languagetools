/**
 * index.ts
 *
 * Central registry for all SilverStripe diagnostics rules.
 *
 * The provider iterates {@link DIAGNOSTIC_RULES} on every document change,
 * passing each rule the same {@link import('./types').RuleCollectContext}
 * so that rules run independently without knowledge of one another.
 *
 * **Adding a new rule:**
 * 1. Create a new file in this folder (e.g. `myNewRule.ts`).
 * 2. Export a constant that satisfies the {@link import('./types').DiagnosticRule} interface.
 * 3. Import that constant here and append it to {@link DIAGNOSTIC_RULES}.
 *
 * No other files need to change — the provider picks up new rules automatically.
 */

import { missingDollarRule } from './missingDollarRule';
import { unclosedBlockRule } from './unclosedBlockRule';
import { unresolvedIncludeRule } from './unresolvedIncludeRule';
import { htmlCommentRule } from './htmlCommentRule';
import type { DiagnosticRule } from './types';

/**
 * Ordered list of active {@link DiagnosticRule} instances.
 *
 * Rules are executed in array order; a later rule may rely on the
 * convention that earlier structural rules (like unclosed blocks) have
 * already been evaluated, though each rule is independently applied.
 */
export const DIAGNOSTIC_RULES: ReadonlyArray<DiagnosticRule> = [
  unclosedBlockRule,
  missingDollarRule,
  unresolvedIncludeRule,
  htmlCommentRule,
];
