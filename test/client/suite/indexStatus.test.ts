/**
 * indexStatus.test.ts — what the status bar shows while indexing and afterwards.
 */

import * as assert from 'assert';
import * as vscode from 'vscode';

import { registerIndexStatus } from '../../../src/client/indexStatus';
import type { IndexingStatus } from '../../../src/shared/protocol';

/** Short, so that the tests need not wait for the real few seconds. */
const VISIBLE_MS = 100;

describe('indexing status', () => {
  const original = vscode.window.createStatusBarItem;
  // VS Code can't say what is in the status bar, so this item remembers it.
  const item = { text: '', visible: false };
  const subscriptions: vscode.Disposable[] = [];
  let report: (status: IndexingStatus) => void;

  /**
   * Turns indexing on or off for the workspace.
   *
   * @param {boolean | undefined} enabled - The setting, or undefined to remove it.
   * @returns {Thenable<void>} Resolves once it is saved.
   */
  const enable = (enabled: boolean | undefined): Thenable<void> =>
    vscode.workspace
      .getConfiguration('silverstripe')
      .update('index.enabled', enabled, vscode.ConfigurationTarget.Workspace);
  /**
   * Waits for a while.
   *
   * @param {number} ms - Milliseconds.
   * @returns {Promise<void>} Resolves after that time.
   */
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  before(() => {
    const fake = Object.assign(item, {
      /**
       * Records that the item is visible.
       *
       * @returns {true} Always true.
       */
      show: () => (item.visible = true),
      /**
       * Records that the item is hidden.
       *
       * @returns {false} Always false.
       */
      hide: () => (item.visible = false),
      /**
       * There is nothing to remove.
       *
       * @returns {undefined} Nothing.
       */
      dispose: () => undefined,
    });
    vscode.window.createStatusBarItem = (() => fake) as unknown as typeof original;
    // Stands in for the client, and keeps the handler so that the tests can call it.
    const client = {
      /**
       * Keeps the handler instead of listening.
       *
       * @param {unknown} _type - The notification, of which there is only one.
       * @param {typeof report} handler - What to call with each status.
       * @returns {{ dispose: () => undefined; }} Something to dispose of.
       */
      onNotification: (_type: unknown, handler: typeof report) => {
        report = handler;
        return {
          /**
           * There is nothing to stop.
           *
           * @returns {undefined} Nothing.
           */
          dispose: () => undefined,
        };
      },
    };
    registerIndexStatus({ subscriptions }, client as never, VISIBLE_MS);
    vscode.window.createStatusBarItem = original;
  });
  after(async () => {
    subscriptions.forEach((s) => s.dispose());
    await enable(undefined);
  });

  it('shows progress, then the outcome, then nothing', async () => {
    await enable(true);
    report({ state: 'started' });
    assert.match(item.text, /Indexing/);
    await sleep(VISIBLE_MS * 2);
    assert.ok(item.visible, 'stays until indexing is done');

    report({ state: 'finished', result: { classCount: 12, templateCount: 3, durationMs: 45 } });
    assert.match(item.text, /12 classes, 3 templates/);
    assert.ok(item.visible);
    await sleep(VISIBLE_MS * 2);
    assert.ok(!item.visible);
  });

  it('is not hidden by the timer of an earlier build', async () => {
    await enable(true);
    report({ state: 'failed' });
    assert.match(item.text, /failed/);
    report({ state: 'started' });
    await sleep(VISIBLE_MS * 2);
    assert.ok(item.visible);
  });

  it('stays hidden when indexing is turned off', async () => {
    await enable(false);
    report({ state: 'started' });
    assert.ok(!item.visible);
  });
});
