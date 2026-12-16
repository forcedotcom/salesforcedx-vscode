/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FsService, NotificationModeService, type TestResult } from '@salesforce/vscode-services/v2';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { Mock as VitestMock } from 'vitest';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { messages } from '../../../src/messages/i18n';
import { showRunOutcomeNotification } from '../../../src/utils/notificationHelpers';
import { trackApexTestResultsVisibility } from '../../../src/views/apexTestResultsVisibility';

const showSuccessNotification = vi.fn((..._a: unknown[]) => Effect.void);
const showErrorWithActions = vi.fn((..._a: unknown[]) => Effect.void);
const showTextDocument = vi.fn(() => Effect.void);
const notificationMode = {
  showSuccessNotification,
  showErrorWithActions
} as unknown as NotificationModeService['Service'];
const ExtProviderLayer = Layer.mergeAll(
  Layer.succeed(ExtensionProviderService, {
    getServicesApi: Effect.succeed({ v2: { services: { NotificationModeService, FsService } } })
  } as unknown as ExtensionProviderService['Service']),
  Layer.succeed(NotificationModeService, notificationMode),
  Layer.succeed(FsService, { showTextDocument } as unknown as FsService['Service'])
);
const reportUri = URI.file('/tmp/test-result-RID.md');
const resultWith = (outcome: string, failing = 0) =>
  ({ tests: [], summary: { outcome, failing } }) as unknown as TestResult;

// The notification-mode and FS services are yielded from the mocked services API (ExtProviderLayer), not
// the Effect context, so erase their requirements at the boundary.
const notify = (
  result: TestResult | undefined,
  {
    uri = reportUri,
    format = 'markdown',
    resultsRevealed = false
  }: { uri?: URI | null; format?: 'markdown' | 'text'; resultsRevealed?: boolean } = {}
) =>
  Effect.runPromise(
    Effect.provide(
      showRunOutcomeNotification(
        messages.apex_test_run_text,
        'SFDX: Run Apex Tests',
        result,
        uri ?? undefined,
        format,
        resultsRevealed
      ) as Effect.Effect<void, unknown, ExtensionProviderService>,
      ExtProviderLayer
    )
  );

/** The actions passed to the most recent showErrorWithActions call. */
const errorActions = () => showErrorWithActions.mock.lastCall?.[1] as { label: string; run: () => unknown }[];

describe('showRunOutcomeNotification', () => {
  const showErrorMessage = vscode.window.showErrorMessage as VitestMock;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the success notification when the run passed', async () => {
    await notify(resultWith('Passed'));
    expect(showSuccessNotification).toHaveBeenCalledTimes(1);
    expect(showErrorWithActions).not.toHaveBeenCalled();
  });

  it('shows a failing-tests error with an Open Report action when tests failed', async () => {
    await notify(resultWith('Failed', 3));
    expect(showSuccessNotification).not.toHaveBeenCalled();
    expect(showErrorWithActions).toHaveBeenCalledWith(
      'SFDX: Run Apex Tests completed with 3 failing test(s). Check the output for details.',
      [{ label: 'Open Report', run: expect.any(Function) }]
    );
  });

  it('opens the report from the Open Report action on the failing-tests error', async () => {
    (vscode.commands.executeCommand as VitestMock).mockResolvedValue(undefined);
    await notify(resultWith('Failed', 1));
    await errorActions()[0].run();
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('markdown.showPreview', reportUri);
  });

  it('omits the Open Report action when no report was generated', async () => {
    await notify(resultWith('Failed', 1), { uri: null });
    expect(showErrorWithActions).toHaveBeenCalledWith(
      'SFDX: Run Apex Tests completed with 1 failing test(s). Check the output for details.',
      []
    );
  });

  it('still previews markdown when refreshing an existing preview fails', async () => {
    (vscode.commands.executeCommand as VitestMock).mockRejectedValueOnce(new Error('refresh failed'));
    await notify(resultWith('Failed', 1));
    await errorActions()[0].run();
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('markdown.showPreview', reportUri);
  });

  it('opens text reports in a focused, non-preview editor', async () => {
    await notify(resultWith('Failed', 1), { format: 'text' });
    await errorActions()[0].run();
    expect(showTextDocument).toHaveBeenCalledWith(reportUri, { preview: false, preserveFocus: false });
  });

  it('shows the failed-to-run error when the run produced no result', async () => {
    await notify(undefined);
    expect(showSuccessNotification).not.toHaveBeenCalled();
    expect(showErrorWithActions).not.toHaveBeenCalled();
    expect(showErrorMessage).toHaveBeenCalledWith('SFDX: Run Apex Tests failed to run');
  });

  it('uses a visible desktop results panel and falls back to the toast when it hides', async () => {
    const view = { visible: true };
    const dispose = trackApexTestResultsVisibility(view);
    try {
      await notify(resultWith('Passed'));
      await notify(resultWith('Failed', 1));
      await notify(undefined);
      expect(showSuccessNotification).not.toHaveBeenCalled();
      expect(showErrorWithActions).not.toHaveBeenCalled();
      expect(showErrorMessage).toHaveBeenCalledExactlyOnceWith('SFDX: Run Apex Tests failed to run');

      view.visible = false;
      await notify(resultWith('Failed', 1));
      expect(errorActions()).toEqual([{ label: 'Open Report', run: expect.any(Function) }]);
    } finally {
      dispose();
    }
  });

  it('uses the desktop results panel while its webview is being initialized', async () => {
    await notify(resultWith('Failed', 2), { resultsRevealed: true });
    expect(showErrorWithActions).not.toHaveBeenCalled();
  });

  it('falls back to notifications in Web Console when Apex Test Runs stays hidden', async () => {
    const original = vscode.env.appName;
    Object.assign(vscode.env, { appName: 'Web Console' });
    try {
      await notify(resultWith('Passed'), { resultsRevealed: true });
      await notify(resultWith('Failed', 1), { resultsRevealed: true });
      expect(showSuccessNotification).not.toHaveBeenCalled();
      expect(showErrorWithActions).not.toHaveBeenCalled();
      await notify(resultWith('Passed'));
      await notify(resultWith('Failed', 1));
      await notify(undefined);
    } finally {
      Object.assign(vscode.env, { appName: original });
    }
    expect(showSuccessNotification).toHaveBeenCalledTimes(1);
    expect(showErrorWithActions).toHaveBeenCalledTimes(1);
    expect(showErrorMessage).toHaveBeenCalledExactlyOnceWith('SFDX: Run Apex Tests failed to run');
  });
});
