/**
 * indexPrompt.ts
 *
 * Asks whether to index a SilverStripe project's PHP.  The answer is saved as
 * `silverstripe.index.enabled`, and an unset value means "not asked yet".
 *
 * The question is per project.  Closing it without choosing leaves the setting
 * unset, so it is asked again the next time the project is opened.
 */

import * as vscode from 'vscode';

import { logError, logInfo } from './logger';

/** The setting's name below `silverstripe.`, and the texts of the buttons. */
const SETTING = 'index.enabled';
const ENABLE = 'Enable';
const ENABLE_EVERYWHERE = 'Enable for All Projects';
const DECLINE = 'No Thanks';

/**
 * Whether the user has agreed to indexing.
 *
 * @returns {boolean} True only when it is turned on, not when it was never answered.
 */
export function isIndexingEnabled(): boolean {
  return currentSetting() === true;
}

/**
 * Asks if the setting is unset and the workspace is a SilverStripe project.
 *
 * @returns {Promise<void>} When the answer is saved, or there was nothing to ask.
 *   Failures are logged.
 */
export async function askToIndex(): Promise<void> {
  try {
    if (typeof currentSetting() === 'boolean' || !(await isSilverStripeProject())) {
      return;
    }
    // Resolves to the text of the button, or undefined when the message is closed.
    const answer = await vscode.window.showInformationMessage(
      'SilverStripe project detected. Enable Indexing to allow completion, hover, and Go to Definition for template variables and methods. Indexing occurs locally and no data ever leaves your device.',
      ENABLE,
      ENABLE_EVERYWHERE,
      DECLINE
    );
    logInfo('Answered the indexing prompt.', { answer: answer ?? 'closed' });
    // Enable and No Thanks are about this project. Closing the message saves nothing.
    if (answer === ENABLE_EVERYWHERE) {
      await save(true, vscode.ConfigurationTarget.Global);
    } else if (answer) {
      await save(answer === ENABLE, vscode.ConfigurationTarget.Workspace);
    }
  } catch (error) {
    logError('Could not ask about indexing.', error);
  }
}

/**
 * For commands that need the index.  Resolves to whether it is now enabled.
 *
 * @returns {Promise<boolean>} True when the user agreed and the setting is saved.
 * @throws {Error} When the setting can't be saved.
 */
export async function offerToEnable(): Promise<boolean> {
  const answer = await vscode.window.showInformationMessage(
    'SilverStripe indexing is turned off for this project. Enable it now?',
    ENABLE,
    'Cancel'
  );
  if (answer !== ENABLE) {
    return false;
  }
  // Without an open folder there is no project to save it in.
  const inProject = vscode.workspace.workspaceFolders !== undefined;
  await save(true, inProject ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
  return true;
}

/**
 * Reads the setting, which has three states.
 *
 * @returns {boolean | null | undefined} True or false once answered, and null or
 *   undefined until then.
 */
function currentSetting(): boolean | null | undefined {
  return vscode.workspace.getConfiguration('silverstripe').get<boolean | null>(SETTING);
}

/**
 * Saves the answer.
 *
 * @param {boolean} enabled - Whether to index.
 * @param {vscode.ConfigurationTarget} target - Whether it applies to this project or to
 *   all of them.
 * @returns {Thenable<void>} When it is saved.
 * @throws {Error} The promise rejects when VS Code can't write the setting.
 */
function save(enabled: boolean, target: vscode.ConfigurationTarget): Thenable<void> {
  return vscode.workspace.getConfiguration('silverstripe').update(SETTING, enabled, target);
}

/**
 * Whether any `composer.json` in the workspace requires a `silverstripe/*` package.
 *
 * @returns {Promise<boolean>} True as soon as one is found.
 * @throws {Error} When the workspace can't be searched.
 */
async function isSilverStripeProject(): Promise<boolean> {
  // Packages have a `composer.json` too, so `vendor` is left out. 20 files are enough.
  const files = await vscode.workspace.findFiles('**/composer.json', '**/{vendor,node_modules}/**', 20);
  for (const file of files) {
    try {
      const composer = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(file)));
      // A package for development only counts as well.
      const packages = Object.keys({ ...composer.require, ...composer['require-dev'] });
      if (packages.some((name) => name.startsWith('silverstripe/'))) {
        return true;
      }
    } catch {
      // Unreadable, so it says nothing about the project.
    }
  }
  return false;
}
