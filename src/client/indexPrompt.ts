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

const SETTING = 'index.enabled';
const ENABLE = 'Enable';
const ENABLE_EVERYWHERE = 'Enable for All Projects';
const DECLINE = 'No Thanks';

export function isIndexingEnabled(): boolean {
  return currentSetting() === true;
}

/** Asks if the setting is unset and the workspace is a SilverStripe project. */
export async function askToIndex(): Promise<void> {
  try {
    if (typeof currentSetting() === 'boolean' || !(await isSilverStripeProject())) {
      return;
    }
    const answer = await vscode.window.showInformationMessage(
      'SilverStripe project detected. Enable Indexing to allow completion, hover, and Go to Definition for template variables and methods. Indexing occurs locally and no data ever leaves your device.',
      ENABLE,
      ENABLE_EVERYWHERE,
      DECLINE
    );
    logInfo('Answered the indexing prompt.', { answer: answer ?? 'closed' });
    if (answer === ENABLE_EVERYWHERE) {
      await save(true, vscode.ConfigurationTarget.Global);
    } else if (answer) {
      await save(answer === ENABLE, vscode.ConfigurationTarget.Workspace);
    }
  } catch (error) {
    logError('Could not ask about indexing.', error);
  }
}

/** For commands that need the index.  Resolves to whether it is now enabled. */
export async function offerToEnable(): Promise<boolean> {
  const answer = await vscode.window.showInformationMessage(
    'SilverStripe indexing is turned off for this project. Enable it now?',
    ENABLE,
    'Cancel'
  );
  if (answer !== ENABLE) {
    return false;
  }
  const inProject = vscode.workspace.workspaceFolders !== undefined;
  await save(true, inProject ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
  return true;
}

function currentSetting(): boolean | null | undefined {
  return vscode.workspace.getConfiguration('silverstripe').get<boolean | null>(SETTING);
}

function save(enabled: boolean, target: vscode.ConfigurationTarget): Thenable<void> {
  return vscode.workspace.getConfiguration('silverstripe').update(SETTING, enabled, target);
}

/** Whether any `composer.json` in the workspace requires a `silverstripe/*` package. */
async function isSilverStripeProject(): Promise<boolean> {
  const files = await vscode.workspace.findFiles('**/composer.json', '**/{vendor,node_modules}/**', 20);
  for (const file of files) {
    try {
      const composer = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(file)));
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
