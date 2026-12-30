/**
 * indexPrompt.test.ts — answers the indexing prompt in a real project.
 */

import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';

import { askToIndex } from '../../../src/client/indexPrompt';

const { Global, Workspace } = vscode.ConfigurationTarget;

describe('indexing prompt', function () {
  this.timeout(30_000);

  // Replaced during these tests, because nobody is there to press a button.
  const original = vscode.window.showInformationMessage;
  let messages: string[] = [];
  /**
   * Answers every message from now on, and starts a new list of `messages`.
   *
   * @param {string} answer - The button to press, or undefined to close the message.
   * @returns {void} Nothing.
   */
  const answerWith = (answer?: string): void => {
    messages = [];
    vscode.window.showInformationMessage = ((message: string) => {
      messages.push(message);
      return Promise.resolve(answer);
    }) as typeof original;
  };
  /**
   * Where `index.enabled` is set, and to what.
   *
   * @returns {ReturnType<vscode.WorkspaceConfiguration['inspect']>}
   *   Its values at each level, or undefined when the setting is unknown.
   */
  const setting = () => vscode.workspace.getConfiguration('silverstripe').inspect('index.enabled');
  /**
   * Removes `index.enabled` from the user and workspace settings.
   *
   * @returns {Promise<void>} Resolves once both are saved.
   */
  const reset = async (): Promise<void> => {
    for (const target of [Global, Workspace]) {
      await vscode.workspace.getConfiguration('silverstripe').update('index.enabled', undefined, target);
    }
  };
  /**
   * How many places `$Title` in the page template is found.
   *
   * @returns {Promise<number>} The number of definitions, which is zero while nothing is
   *   indexed.
   */
  const found = async (): Promise<number> => {
    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const uri = vscode.Uri.file(path.join(root, 'app/templates/Layout/Page.ss'));
    const document = await vscode.workspace.openTextDocument(uri);
    const position = document.positionAt(document.getText().indexOf('$Title') + 2);
    return (
      await vscode.commands.executeCommand<unknown[]>('vscode.executeDefinitionProvider', uri, position)
    ).length;
  };
  /**
   * Waits until `$Title` can, or can no longer, be found.
   *
   * @param {boolean} expected - Whether it should be found.
   * @returns {Promise<void>} Resolves once it is as expected.
   * @throws {AssertionError} If it is still not after about three seconds.
   */
  const waitUntilFound = async (expected: boolean): Promise<void> => {
    for (let i = 0; i < 60 && (await found()) > 0 !== expected; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.strictEqual((await found()) > 0, expected);
  };

  beforeEach(reset);
  after(async () => {
    vscode.window.showInformationMessage = original;
    await reset();
  });

  it('indexes nothing until answered, then starts straight away', async () => {
    await waitUntilFound(false);
    answerWith('Enable');
    await askToIndex();
    assert.strictEqual(messages.length, 1);
    assert.strictEqual(setting()?.workspaceValue, true);
    await waitUntilFound(true);

    await askToIndex();
    assert.strictEqual(messages.length, 1, 'not asked again');
  });

  it('can be answered for all projects', async () => {
    answerWith('Enable for All Projects');
    await askToIndex();
    assert.deepStrictEqual([setting()?.globalValue, setting()?.workspaceValue], [true, undefined]);
  });

  it('remembers a no, and asks again when closed without an answer', async () => {
    answerWith(undefined);
    await askToIndex();
    assert.strictEqual(setting()?.workspaceValue, undefined);
    answerWith('No Thanks');
    await askToIndex();
    assert.strictEqual(messages.length, 1);
    assert.strictEqual(setting()?.workspaceValue, false);
    await askToIndex();
    assert.strictEqual(messages.length, 1);
  });

  it('is offered by the re-index command when indexing is off', async () => {
    answerWith('Enable');
    await vscode.commands.executeCommand('silverstripe.reindexProject');
    // Only the question: the result goes to the status bar.
    assert.strictEqual(messages.length, 1);
    assert.match(messages[0], /turned off/);
    assert.ok((await found()) > 0);
  });
});
