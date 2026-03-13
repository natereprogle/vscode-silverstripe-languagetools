/**
 * extension.ts
 *
 * VS Code extension entry point.
 *
 * This file is intentionally thin - it only wires up the four feature
 * providers.  Each provider lives in its own module under `src/providers/`.
 *
 * Features provided by this extension:
 *   1. Syntax highlighting  - registered via the TextMate grammar in package.json.
 *   2. Auto-closing tags    - `providers/autoCloseTags.ts`
 *   3. Code completion      - `providers/completionProvider.ts`
 *   4. Hover documentation  - `providers/hoverProvider.ts`
 *   5. Document formatting  - `providers/documentFormatter.ts`
 *   6. Go-to-Definition     - `providers/definitionProvider.ts` + `indexer/`
 *
 * Why not replace the HTML language server?
 * ─────────────────────────────────────────
 * VS Code bundles a built-in HTML language server that provides rich editing
 * features for *.html files.  Replacing or overriding it would break CSS
 * class IntelliSense, tag/attribute completion, hover documentation, and more.
 * Instead, this extension adds value as a formatter while leaving all built-in
 * HTML features intact.  Users who want SilverStripe formatting for *.html files
 * can invoke the command from the command palette or bind it to a key shortcut.
 */

import * as vscode from 'vscode';
import { registerAutoCloseSupport } from './providers/autoCloseTags';
import { registerCompletionSupport } from './providers/completionProvider';
import { registerDocumentFormatterSupport } from './providers/documentFormatter';
import { registerHoverSupport } from './providers/hoverProvider';
import { registerDefinitionSupport } from './providers/definitionProvider';
import { registerDiagnosticsSupport } from './providers/diagnosticsProvider';
import { registerIndexerSupport } from './indexer';
import type { PhpIndex } from './indexer/phpIndexer';
import {
  initialiseLogger,
  registerUnhandledErrorLogging,
  logError,
  logInfo,
} from './logger';

/**
 * Called once by VS Code when the extension is first activated (e.g. when a
 * `.ss` file is opened). Registers all feature providers against the VS Code
 * extension context.
 *
 * @param context - The VS Code extension context. Anything pushed onto
 *   `context.subscriptions` is automatically disposed when the extension
 *   deactivates, so we never need to manually call `.dispose()` on
 *   providers, event listeners, or commands registered here.
 *
 * @remarks
 * The `context.subscriptions.push(...)` pattern is VS Code's standard disposal
 * mechanism. Each provider registration returns a `Disposable`; pushing it onto
 * `subscriptions` ensures VS Code cleans up listeners, virtual document providers,
 * and command registrations when the extension is deactivated or uninstalled —
 * no manual lifecycle management needed.
 */
export function activate(context: vscode.ExtensionContext): void {
  initialiseLogger(context);
  registerUnhandledErrorLogging(context);
  logInfo('Activating extension.');

  const registerFeature = (name: string, register: () => void): void => {
    try {
      register();
      logInfo(`Registered ${name}.`);
    } catch (error) {
      logError(`Failed to register ${name}.`, error);
      void vscode.window.showErrorMessage(
        `SilverStripe: ${name} failed to initialise. See Output > SilverStripe Language Tools for details.`
      );
    }
  };

  registerFeature('auto-close support', () => registerAutoCloseSupport(context));
  registerFeature('completion support', () => registerCompletionSupport(context));
  registerFeature('hover support', () => registerHoverSupport(context));
  registerFeature('document formatter support', () => registerDocumentFormatterSupport(context));

  // Set up the PHP indexer and get the index accessor used by the definition provider.
  let getIndex: () => PhpIndex | null = () => null;
  registerFeature('indexer support', () => {
    getIndex = registerIndexerSupport(context);
  });

  registerFeature('definition support', () => registerDefinitionSupport(context, getIndex));
  registerFeature('diagnostics support', () => registerDiagnosticsSupport(context));
  logInfo('Extension activation complete.');
}

/**
 * Called by VS Code when the extension is deactivated (e.g. on window close or
 * extension uninstall). Synchronous cleanup only — do not await here.
 *
 * @remarks
 * All disposables were registered via `context.subscriptions` in {@link activate},
 * so VS Code disposes them automatically before calling this function.
 * Nothing additional needs to be cleaned up here.
 */
export function deactivate(): void {
  logInfo('Deactivating extension.');
}
