/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect } from '@playwright/test';
import {
  clickCodeLens,
  continueDebugSession,
  ensureOutputPanelOpen,
  hidePanel,
  openFileByName,
  verifyNoTestRunInProgress
} from '@salesforce/playwright-vscode-ext';
import * as Schema from 'effect/Schema';
import { readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { TestResult } from '@salesforce/vscode-services/v2';
import { URI } from 'vscode-uri';
import { quickLaunchTest as test } from '../fixtures/quickLaunchFixtures';

const observationSchema = Schema.fromJsonString(
  Schema.Struct({
    extensionPaths: Schema.Array(Schema.String),
    sessions: Schema.Array(Schema.Unknown)
  })
);

test('Packaged quick launch preserves selected results, log file, and debugger input', async ({
  page,
  workspaceDir,
  installedExtensionsDir,
  testClass
}) => {
  test.setTimeout(600_000);
  const resultFile = join(workspaceDir, '.sfdx', 'tools', 'testresults', 'apex', 'test-result-default.json');
  const sessionsFile = join(workspaceDir, '.quick-launch-sessions.json');

  await test.step('verify Replay Debugger and services are installed VSIXs', async () => {
    expect(installedExtensionsDir, 'This test must run from packaged extensions').toBeDefined();
    await expect(async () => {
      const observed = Schema.decodeUnknownSync(observationSchema)(await readFile(sessionsFile, 'utf8'));
      expect(observed.sessions, 'The launch observer must be ready').toEqual([]);
      expect(observed.extensionPaths, 'Replay Debugger and services must load from installed VSIXs').toEqual([
        expect.stringContaining(`${installedExtensionsDir}${sep}`),
        expect.stringContaining(`${installedExtensionsDir}${sep}`)
      ]);
    }).toPass({ timeout: 30_000 });
  });

  for (const [index, codeLens] of ['Debug Test', 'Debug All Tests'].entries()) {
    await test.step(`verify ${codeLens} result and launch`, async () => {
      await openFileByName(page, `${testClass}.cls`);
      await ensureOutputPanelOpen(page);
      await hidePanel(page);
      await clickCodeLens(page, codeLens, { timeout: 180_000 });
      await expect(async () => {
        const { sessions } = Schema.decodeUnknownSync(observationSchema)(await readFile(sessionsFile, 'utf8'));
        expect(sessions, 'Each quick launch must start exactly one replay').toHaveLength(index + 1);
        const result = JSON.parse(await readFile(resultFile, 'utf8')) as TestResult;
        const expectedMethods = index === 0 ? ['selectedFails'] : ['notSelected', 'selectedFails'];
        expect(result.tests.map(item => item.methodName).toSorted(), 'Only selected tests may run').toEqual(
          expectedMethods
        );
        expect(
          result.tests.find(item => item.methodName === 'selectedFails'),
          'Failing tests must still replay'
        ).toMatchObject({ fullName: `${testClass}.selectedFails`, outcome: 'Fail' });
        const logId = result.tests[0].apexLogId;
        expect(logId, 'Sync results must identify the replay log').toMatch(/^07L[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/);
        expect(
          result.tests.every(item => item.apexLogId === logId),
          'A synchronous class run shares one log'
        ).toBe(true);
        const logPath = join(workspaceDir, '.sfdx', 'tools', 'debug', 'logs', `${logId}.log`);
        const body = await readFile(logPath, 'utf8');
        expect(body, 'Downloaded log must contain the selected test execution').toContain(`${testClass}.selectedFails`);
        expect(sessions[index], 'The saved log must be passed unchanged to the replay debugger').toMatchObject({
          type: 'apex-replay',
          request: 'launch',
          stopOnEntry: false,
          trace: true,
          // vscode-uri normalizes Windows drive letters when producing fsPath.
          logFilePath: URI.file(logPath).fsPath,
          logFileName: `${logId}.log`,
          logFileContents: body
        });
      }).toPass({ timeout: 90_000 });
      await continueDebugSession(page, []);
      await verifyNoTestRunInProgress(page);
    });
  }
});
