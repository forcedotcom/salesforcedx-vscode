/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  TargetOrgRef,
  DefaultOrgInfoSchema,
  TraceFlagItemStruct,
  TraceFlagService,
  TraceFlagNotFoundError,
  TraceFlagUpdateError,
  ChannelService,
  NotificationModeService,
  PromptService,
  UserCancellationError
} from '@salesforce/vscode-services/v2';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Cause from 'effect/Cause';
import * as Schema from 'effect/Schema';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { editDebugLevelCommand } from '../../../src/commands/traceflags/traceflagsCommands';
import * as apexLogRuntime from '../../../src/services/runtime';
import {
  createTraceFlagsUri,
  TraceFlagsContentProviderService
} from '../../../src/traceFlags/traceFlagsContentProvider';
import { debugLevel } from './debugLevelFixture';

const orgId = '00D000000000001';
const getDebugLevels = vi.fn<TraceFlagService['Service']['getDebugLevels']>(() => Effect.succeed([debugLevel]));
const updateDebugLevel = vi.fn<TraceFlagService['Service']['updateDebugLevel']>(() => Effect.void);
const refresh = vi.fn();
const showSuccessNotification = vi.fn(() => Effect.void);
const considerUndefinedAsCancellation = <T>(value: T | undefined) =>
  value === undefined ? Effect.fail(new UserCancellationError({ message: 'Cancelled' })) : Effect.succeed(value);

const run = (targetOrg: { orgId?: string } = { orgId }, command = editDebugLevelCommand(debugLevel.id)) =>
  Effect.gen(function* () {
    const ref = yield* SubscriptionRef.make(Schema.decodeUnknownSync(DefaultOrgInfoSchema)(targetOrg));
    return yield* command.pipe(
      Effect.provideService(TargetOrgRef, ref),
      Effect.provideService(ExtensionProviderService, {
        getServicesApi: Effect.succeed({
          v2: {
            services: {
              TargetOrgRef,
              DefaultOrgInfoSchema,
              TraceFlagService,
              PromptService,
              NotificationModeService
            }
          }
        })
      } as unknown as ExtensionProviderService['Service']),
      Effect.provideService(TraceFlagService, {
        getDebugLevels,
        updateDebugLevel
      } as unknown as TraceFlagService['Service']),
      Effect.provideService(PromptService, { considerUndefinedAsCancellation } as unknown as PromptService['Service']),
      Effect.provideService(NotificationModeService, {
        showSuccessNotification
      } as unknown as NotificationModeService['Service']),
      Effect.provideService(TraceFlagsContentProviderService, {
        refresh
      } as unknown as TraceFlagsContentProviderService['Service'])
    );
  }).pipe(Effect.runPromiseExit);

const expectCancellation = (exit: Exit.Exit<unknown, unknown>) => {
  expect(
    Exit.isFailure(exit) &&
      exit.cause.reasons.some(reason => Cause.isFailReason(reason) && reason.error instanceof UserCancellationError)
  ).toBe(true);
};

const pick = (categoryLabel: string, value?: string) => {
  vi.mocked(vscode.window.showQuickPick)
    .mockImplementationOnce(async items =>
      (items as readonly vscode.QuickPickItem[]).find(item => item.label === categoryLabel)
    )
    .mockImplementationOnce(async items =>
      (items as readonly vscode.QuickPickItem[]).find(item => item.label === value)
    );
};

describe('editDebugLevelCommand', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDebugLevels.mockReturnValue(
      Effect.succeed([debugLevel, { ...debugLevel, id: '7dl000000000002', apexCode: 'NONE' }])
    );
    updateDebugLevel.mockReturnValue(Effect.void);
  });

  it('shows only the selected record’s categories and current values, with a shared-record warning', async () => {
    pick('Apex code');
    await run();

    expect(vscode.window.showQuickPick).toHaveBeenNthCalledWith(
      1,
      expect.arrayContaining([
        expect.objectContaining({ label: 'Apex code', description: 'FINEST' }),
        expect.objectContaining({ label: 'Visualforce', description: 'FINER' })
      ]),
      expect.objectContaining({ title: 'ReplayDebuggerLevels — changes affect every trace flag using this DebugLevel' })
    );
    const categories = vi.mocked(vscode.window.showQuickPick).mock.calls[0][0] as vscode.QuickPickItem[];
    expect(categories.map(item => item.label)).toEqual([
      'Apex code',
      'Apex profiling',
      'Callout',
      'Database',
      'NBA',
      'System',
      'Validation',
      'Visualforce',
      'Wave',
      'Workflow'
    ]);
    expect(categories.map(item => item.description)).toEqual([
      'FINEST',
      'NONE',
      'NONE',
      'INFO',
      'NONE',
      'DEBUG',
      'NONE',
      'FINER',
      'NONE',
      'NONE'
    ]);
    expect(vscode.window.showInputBox).not.toHaveBeenCalled();
  });

  it('selects an existing DebugLevel from the palette before editing its categories', async () => {
    const selectedDebugLevel: typeof debugLevel = {
      ...debugLevel,
      id: '7dl000000000002',
      masterLabel: 'Other level',
      apexCode: 'NONE'
    };
    getDebugLevels.mockReturnValue(Effect.succeed([debugLevel, selectedDebugLevel]));
    vi.mocked(vscode.window.showQuickPick).mockImplementationOnce(async items =>
      (items as readonly vscode.QuickPickItem[]).find(item => item.label === selectedDebugLevel.masterLabel)
    );
    pick('Apex code', 'ERROR');

    expect(await run({ orgId }, editDebugLevelCommand())).toMatchObject({ _tag: 'Success' });

    expect(vscode.window.showQuickPick).toHaveBeenNthCalledWith(
      1,
      expect.arrayContaining([
        expect.objectContaining({ label: debugLevel.masterLabel, debugLevelId: debugLevel.id }),
        expect.objectContaining({ label: selectedDebugLevel.masterLabel, debugLevelId: selectedDebugLevel.id })
      ]),
      expect.objectContaining({ placeHolder: 'Select a debug level' })
    );
    expect(vscode.window.showQuickPick).toHaveBeenNthCalledWith(
      2,
      expect.arrayContaining([expect.objectContaining({ label: 'Apex code', description: 'NONE' })]),
      expect.anything()
    );
    expect(updateDebugLevel).toHaveBeenCalledExactlyOnceWith(selectedDebugLevel.id, { ApexCode: 'ERROR' });
    expect(refresh).toHaveBeenCalledExactlyOnceWith(orgId);
  });

  it('does not edit or refresh when canceling the palette DebugLevel picker', async () => {
    vi.mocked(vscode.window.showQuickPick).mockResolvedValueOnce(undefined);

    expectCancellation(await run({ orgId }, editDebugLevelCommand()));
    expect(vscode.window.showQuickPick).toHaveBeenCalledTimes(1);
    expect(updateDebugLevel).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(showSuccessNotification).not.toHaveBeenCalled();
  });

  it('reports an empty org without opening a picker from the palette', async () => {
    getDebugLevels.mockReturnValue(Effect.succeed([]));

    expect(await run({ orgId }, editDebugLevelCommand())).toMatchObject({ _tag: 'Success' });

    expect(showSuccessNotification).toHaveBeenCalledExactlyOnceWith(
      'SFDX: Edit Debug Level Categories',
      'No debug levels to edit.'
    );
    expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    expect(updateDebugLevel).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('offers only allowed levels and marks the selected category’s current value', async () => {
    pick('Visualforce');
    await run();

    expect(vscode.window.showQuickPick).toHaveBeenNthCalledWith(
      2,
      ['NONE', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'FINE', 'FINER', 'FINEST'].map(level => ({
        label: level,
        level,
        description: level === 'FINER' ? '(current)' : undefined
      })),
      expect.objectContaining({
        placeHolder: 'Select level for Visualforce',
        title: 'ReplayDebuggerLevels — changes affect every trace flag using this DebugLevel'
      })
    );
  });

  it.each([
    ['Apex code', 'ApexCode'],
    ['Apex profiling', 'ApexProfiling'],
    ['Callout', 'Callout'],
    ['Database', 'Database'],
    ['NBA', 'Nba'],
    ['System', 'System'],
    ['Validation', 'Validation'],
    ['Visualforce', 'Visualforce'],
    ['Wave', 'Wave'],
    ['Workflow', 'Workflow']
  ])('updates only %s on the existing ID and refreshes after success', async (label, field) => {
    pick(label, 'ERROR');

    expect(await run()).toMatchObject({ _tag: 'Success' });

    expect(updateDebugLevel).toHaveBeenCalledExactlyOnceWith(debugLevel.id, { [field]: 'ERROR' });
    expect(refresh).toHaveBeenCalledExactlyOnceWith(orgId);
    expect(updateDebugLevel.mock.invocationCallOrder[0]).toBeLessThan(refresh.mock.invocationCallOrder[0]);
    expect(showSuccessNotification).toHaveBeenCalledExactlyOnceWith(
      'SFDX: Edit Debug Level Categories',
      'Debug level updated.'
    );
    expect(debugLevel.apexCode).toBe('FINEST');
  });

  it.each(['category', 'value'])('does not update or refresh when canceling the %s picker', async picker => {
    vi.mocked(vscode.window.showQuickPick).mockResolvedValueOnce(undefined);
    if (picker === 'value') {
      vi.mocked(vscode.window.showQuickPick).mockReset();
      pick('Apex code');
    }

    expectCancellation(await run());
    expect(vscode.window.showQuickPick).toHaveBeenCalledTimes(picker === 'category' ? 1 : 2);
    expect(updateDebugLevel).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(showSuccessNotification).not.toHaveBeenCalled();
  });

  it('does nothing when choosing the current value', async () => {
    pick('Apex code', 'FINEST');
    await run();

    expect(updateDebugLevel).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(showSuccessNotification).not.toHaveBeenCalled();
  });

  it.each(['Failed to update debug level: write rejected', 'Failed to update debug level: write rejected.'])(
    'reports %s once with a terminal period, refreshes, and never claims success',
    async message => {
      pick('Apex code', 'DEBUG');
      updateDebugLevel.mockReturnValue(Effect.fail(new TraceFlagUpdateError({ message })));

      await run();

      expect(vscode.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(
        'Failed to update debug level: write rejected.'
      );
      expect(refresh).toHaveBeenCalledExactlyOnceWith(orgId);
      expect(showSuccessNotification).not.toHaveBeenCalled();
      expect(debugLevel.apexCode).toBe('FINEST');
    }
  );

  it('surfaces a failed refresh read after a rejected update instead of publishing an empty DebugLevel list', async () => {
    const appendToChannel = vi.fn(() => Effect.void);
    const contentRuntime = ManagedRuntime.make(
      Layer.mergeAll(
        Layer.succeed(ExtensionProviderService, {
          getServicesApi: Effect.succeed({
            v2: { services: { TraceFlagItemStruct, TraceFlagService, ChannelService } }
          })
        } as unknown as ExtensionProviderService['Service']),
        Layer.succeed(TraceFlagService, {
          getTraceFlags: () => Effect.succeed([]),
          getDebugLevels
        } as unknown as TraceFlagService['Service']),
        Layer.succeed(ChannelService, { appendToChannel } as unknown as ChannelService['Service'])
      )
    );
    const runtimeSpy = vi
      .spyOn(apexLogRuntime, 'getRuntime')
      .mockReturnValue(contentRuntime as unknown as ReturnType<typeof apexLogRuntime.getRuntime>);

    try {
      const { provider } = await contentRuntime.runPromise(
        TraceFlagsContentProviderService.pipe(Effect.provide(TraceFlagsContentProviderService.layer))
      );
      const token = new vscode.CancellationTokenSource().token;
      const readDocument = () => provider.provideTextDocumentContent(createTraceFlagsUri(orgId), token);
      expect(JSON.parse(await readDocument()).debugLevels).toContainEqual(debugLevel);

      const refreshedContent: Promise<string>[] = [];
      refresh.mockImplementationOnce(() => refreshedContent.push(readDocument()));
      updateDebugLevel.mockImplementationOnce(() => {
        getDebugLevels.mockReturnValue(Effect.fail(new TraceFlagNotFoundError({ message: 'DebugLevel read denied' })));
        return Effect.fail(new TraceFlagUpdateError({ message: 'write rejected' }));
      });
      pick('Apex code', 'DEBUG');

      await run();

      expect(refresh).toHaveBeenCalledExactlyOnceWith(orgId);
      const [refreshedDocument] = await Promise.all(refreshedContent);
      expect(JSON.parse(refreshedDocument)).toEqual({ error: expect.stringContaining('DebugLevel read denied') });
      expect(appendToChannel).toHaveBeenCalledWith(expect.stringContaining('Debug levels fetch failed'));
      expect(vscode.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith('write rejected.');
      expect(showSuccessNotification).not.toHaveBeenCalled();
    } finally {
      runtimeSpy.mockRestore();
      await contentRuntime.dispose();
    }
  });

  it('refreshes and reports a missing record rather than editing another DebugLevel', async () => {
    getDebugLevels.mockReturnValue(Effect.succeed([{ ...debugLevel, id: '7dl000000000002' }]));

    await run();

    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
      `Debug level ${debugLevel.id} no longer exists in the current org.`
    );
    expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
    expect(updateDebugLevel).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledExactlyOnceWith(orgId);
  });

  it('does not fetch or edit when no target org is selected', async () => {
    await run({});

    expect(getDebugLevels).not.toHaveBeenCalled();
    expect(updateDebugLevel).not.toHaveBeenCalled();
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
      'No target org selected. Set a default org to manage trace flags.'
    );
  });
});
