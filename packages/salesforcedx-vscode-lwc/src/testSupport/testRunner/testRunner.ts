/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { path } from '@salesforce/effect-ext-utils/path';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { escapeStrForRegex } from 'jest-regex-util';
import type * as vscode from 'vscode';
import { nls } from '../../messages';
import { getRuntime } from '../../services/runtime';
import { isTestCaseInfo, type TestExecutionInfo, type TestRunType } from '../types';
import { workspace } from '../workspace';
import { workspaceService } from '../workspace/workspaceService';
import { type SfTask, taskService } from './taskService';
import { testResultsWatcher } from './testResultsWatcher';

/**
 * Returns the path to pass to Jest's --runTestsByPath.
 * On Windows, relative paths are required. On macOS, /var/folders is a symlink to
 * /private/var/folders; Jest resolves rootDir via realpathSync so the path must use
 * the realpath prefix. Strip the leading /private prefix via string replacement rather
 * than fs.realpathSync (which is banned for web-extension compatibility).
 */
const normalizeRunTestsByPath = (cwd: string, testFsPath: string) => {
  if (process.platform.startsWith('win32')) {
    return path.relative(cwd, testFsPath);
  }
  // /var/folders on macOS is a fixed symlink to /private/var/folders.
  // Add /private prefix so the path matches Jest's realpathSync-resolved rootDir.
  if (process.platform === 'darwin' && testFsPath.startsWith('/var/')) {
    return `/private${testFsPath}`;
  }
  return testFsPath;
};

/**
 * Returns testNamePattern flag and escaped test name
 * @param TestExecutionInfo
 */
export const getTestNamePatternArgs = (testName: string) => ['--testNamePattern', `${escapeStrForRegex(testName)}`];

type JestExecutionInfo = {
  jestArgs: string[];
  jestOutputFilePath: string;
};

/**
 * Test Runner class for running/debugging/watching Jest tests.
 */
export class TestRunner {
  private testExecutionInfo: TestExecutionInfo;
  private testRunType: TestRunType;
  private testRunId: string;
  private logName?: string;
  /**
   * Create a test runner from test execution info.
   * @param testExecutionInfo Test Execution information
   * @param testRunType Run, Watch or Debug
   * @param logName Telemetry log name. If specified we will send command telemetry event when task finishes
   */
  constructor(testExecutionInfo: TestExecutionInfo, testRunType: TestRunType, logName?: string) {
    this.testRunId = globalThis.crypto.randomUUID();
    this.testExecutionInfo = testExecutionInfo;
    this.testRunType = testRunType;
    this.logName = logName;
  }

  /**
   * Determine jest command line arguments and output file path.
   * @param workspaceFolder workspace folder of the test
   */
  public async getJestExecutionInfo(workspaceFolder: vscode.WorkspaceFolder): Promise<JestExecutionInfo | undefined> {
    const { testRunId, testRunType, testExecutionInfo } = this;
    const { kind, testUri } = testExecutionInfo;
    const { fsPath: testFsPath } = testUri;
    const tempFolder = await testResultsWatcher.getTempFolder(workspaceFolder);

    const testResultFileName = `test-result-${testRunId}.json`;
    const outputFilePath = path.join(tempFolder, testResultFileName);
    // Specify --runTestsByPath if running test on individual files
    let runTestsByPathArgs: string[];
    if (kind === 'testFile' || kind === 'testCase') {
      const workspaceFolderFsPath = workspaceFolder.uri.fsPath;
      runTestsByPathArgs = ['--runTestsByPath', normalizeRunTestsByPath(workspaceFolderFsPath, testFsPath)];
    } else {
      runTestsByPathArgs = [];
    }
    const testNamePatternArgs =
      isTestCaseInfo(testExecutionInfo) && testExecutionInfo.testName
        ? getTestNamePatternArgs(testExecutionInfo.testName)
        : [];

    const runModeArgs = testRunType === 'watch' ? ['--watch'] : [];
    const args = [
      ...runModeArgs,
      '--json',
      '--outputFile',
      outputFilePath,
      '--testLocationInResults',
      ...runTestsByPathArgs,
      ...testNamePatternArgs
    ];
    return {
      jestArgs: args,
      jestOutputFilePath: outputFilePath
    };
  }

  /**
   * Generate shell execution info necessary for task execution
   */
  public async getShellExecutionInfo() {
    const workspaceFolder = await getRuntime().runPromise(
      workspace.getTestWorkspaceFolder(this.testExecutionInfo.testUri)
    );
    if (workspaceFolder) {
      const jestExecutionInfo = await this.getJestExecutionInfo(workspaceFolder);
      if (jestExecutionInfo) {
        const { jestArgs, jestOutputFilePath } = jestExecutionInfo;
        const cwd = workspaceFolder.uri.fsPath;
        const result = await getRuntime().runPromise(workspace.getLwcTestRunnerExecutable(cwd));
        const cliArgs: string[] = workspace.getCliArgsFromJestArgs(jestArgs, this.testRunType);
        if (Option.isSome(result)) {
          return {
            workspaceFolder,
            command: result.value,
            args: cliArgs,
            testResultFsPath: jestOutputFilePath
          };
        }
      }
    }
  }

  /**
   * Start watching test results if needed
   * @param testResultFsPath test result file path
   */
  public startWatchingTestResults(testResultFsPath: string) {
    testResultsWatcher.watchTestResults(testResultFsPath);
  }

  private getTaskName() {
    // Only run and watch uses tasks for execution
    switch (this.testRunType) {
      case 'run':
        return nls.localize('run_test_task_name');
      case 'watch':
        return nls.localize('watch_test_task_name');
      default:
        return nls.localize('default_task_name');
    }
  }

  /**
   * Create and start a task for test execution.
   * Returns the task wrapper on task creation if successful.
   */
  public async executeAsSfTask(): Promise<SfTask | undefined> {
    const shellExecutionInfo = await this.getShellExecutionInfo();
    if (shellExecutionInfo) {
      const { command, args, workspaceFolder, testResultFsPath } = shellExecutionInfo;
      this.startWatchingTestResults(testResultFsPath);
      const taskName = this.getTaskName();
      const sfTask = taskService.createTask(this.testRunId, taskName, workspaceFolder, command, args);
      if (this.logName) {
        const logName = this.logName;
        const startTime = globalThis.performance.now();
        sfTask.onDidEnd(() => {
          getRuntime().runFork(
            Effect.void.pipe(
              Effect.withSpan(logName, {
                attributes: {
                  workspaceType: workspaceService.getCurrentWorkspaceTypeForTelemetry(),
                  executionTime: globalThis.performance.now() - startTime
                }
              })
            )
          );
        });
      }
      return sfTask.execute();
    }
  }
}
