import type { EmbeddedLanguageMode } from '../embedded/regions';

/**
 * Metadata describing an embedded language for which the hover provider should
 * delegate to VS Code's native language server.
 */
export interface EmbeddedHoverLanguage {
  /**
   * File extension (including the leading `.`) used when constructing the
   * virtual document URI, e.g. `'.html'`, `'.css'`, `'.js'`.  VS Code uses
   * the extension to infer the language if no explicit `languageId` is set.
   */
  extension: string;
  /**
   * The VS Code language identifier associated with this mode.  Passed to
   * `vscode.languages.setTextDocumentLanguage` to ensure the correct language
   * server handles the virtual document.
   */
  languageId: 'html' | 'css' | 'javascript';
  /**
   * The embedded language mode string; mirrors `languageId` and is encoded
   * into the virtual document URI's query string so the content provider can
   * reconstruct which mode was requested without a separate lookup table.
   */
  mode: 'html' | 'css' | 'javascript';
}

/**
 * Map an {@link EmbeddedLanguageMode} to its corresponding
 * {@link EmbeddedHoverLanguage} descriptor, or return `undefined` for modes
 * that have their own dedicated hover handler.
 *
 * @param mode - The language mode at the current cursor position.
 * @returns An {@link EmbeddedHoverLanguage} when the mode should be handled by
 *   VS Code's native HTML/CSS/JS language server, or `undefined` for
 *   `'silverstripe'` and `'silverstripe-comment'` modes — those are handled
 *   directly by the SilverStripe hover provider with its own keyword/variable
 *   documentation logic.
 */
export function getEmbeddedHoverLanguage(
  mode: EmbeddedLanguageMode
): EmbeddedHoverLanguage | undefined {
  switch (mode) {
    case 'html':
      return {
        extension: '.html',
        languageId: 'html',
        mode: 'html',
      };
    case 'css':
      return {
        extension: '.css',
        languageId: 'css',
        mode: 'css',
      };
    case 'javascript':
      return {
        extension: '.js',
        languageId: 'javascript',
        mode: 'javascript',
      };
    default:
      return undefined;
  }
}
