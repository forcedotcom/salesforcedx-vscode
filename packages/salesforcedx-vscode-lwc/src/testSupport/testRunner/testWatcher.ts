/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { type TestExecutionInfo } from '../types';
import { LWC_TEST_WATCH_LOG_NAME, SF_LWC_JEST_IS_WATCHING_FOCUSED_FILE_CONTEXT } from '../types/constants';
import { type SfTask } from './taskService';
import { TestRunner } from './testRunner';

/**
 * Test Watcher class for watching Jest tests
 */
class TestWatcher {
  private watchedTests: Map<string, SfTask> = new Map();

  /**
   * Start watching tests from provided test execution info
   * @param testExecutionInfo test execution info
   */
  public async watchTest(testExecutionInfo: TestExecutionInfo) {
    const testRunner = new TestRunner(testExecutionInfo, 'watch', LWC_TEST_WATCH_LOG_NAME);
    try {
      const sfTask = await testRunner.executeAsSfTask();
      if (sfTask) {
        const { testUri } = testExecutionInfo;
        const { fsPath } = testUri;
        sfTask.onDidEnd(() => {
          this.watchedTests.delete(fsPath);
          this.setWatchingContext(testUri);
        });
        this.watchedTests.set(fsPath, sfTask);
        this.setWatchingContext(testUri);
        return sfTask;
      }
    } catch (error) {
      Console.error(error).pipe(Effect.runSync);
    }
  }

  /**
   * Stop watching tests from provided test execution info
   * @param testExecutionInfo test execution info
   */
  public stopWatchingTest(testExecutionInfo: TestExecutionInfo) {
    const { testUri } = testExecutionInfo;
    const { fsPath } = testUri;
    const watchTestTask = this.watchedTests.get(fsPath);
    if (watchTestTask) {
      watchTestTask.terminate();
    }
    this.watchedTests.delete(fsPath);
    this.setWatchingContext(testUri);
  }

  /**
   * Stop watching all tests.
   */
  public stopWatchingAllTests() {
    for (const [fsPath, watchTestTask] of this.watchedTests.entries()) {
      if (watchTestTask) {
        watchTestTask.terminate();
      }
      this.watchedTests.delete(fsPath);
      this.setWatchingContext(URI.file(fsPath));
    }
  }

  /**
   * Determine if we are watching the test uri
   * @param testUri uri of the test
   */
  public isWatchingTest(testUri: URI) {
    const { fsPath } = testUri;
    return this.watchedTests.has(fsPath);
  }

  /**
   * Execute setContext command if applicable so that start/stop watching buttons
   * display appropriately in editor/title
   * @param testUri uri of the test
   */
  public setWatchingContext(testUri: URI) {
    if (vscode.window.activeTextEditor?.document.uri.fsPath === testUri.fsPath) {
      vscode.commands.executeCommand(
        'setContext',
        SF_LWC_JEST_IS_WATCHING_FOCUSED_FILE_CONTEXT,
        this.isWatchingTest(testUri)
      );
    }
  }
}

export const testWatcher = new TestWatcher();
