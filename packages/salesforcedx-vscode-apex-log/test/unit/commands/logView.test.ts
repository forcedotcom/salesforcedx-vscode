/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  ApexLogService,
  DebugLevelCreateError,
  FsService,
  PromptService,
  SettingsChangePubSub,
  SettingsService,
  TargetOrgRef,
  TraceFlagService,
  UserCancellationError,
  WorkspaceService,
  type ApexLogListItem,
  type DefaultOrgInfo,
  type OrgId,
  type SalesforceVSCodeServicesApiV2,
  type TraceFlagItem
} from '@salesforce/vscode-services/v2';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as PubSub from 'effect/PubSub';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as TestClock from 'effect/testing/TestClock';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { mergeLogs } from '../../../src/logs/logEntries';
import { logViewCommand, runPanel } from '../../../src/logs/panel/logPanel';
import { TraceFlagsContentProviderService } from '../../../src/traceFlags/traceFlagsContentProvider';
import { debugLevel } from '../traceFlags/debugLevelFixture';

const workspace = URI.parse('memfs:/project');
const logs = Utils.joinPath(workspace, '.sfdx', 'tools', 'debug', 'logs');
const id = '07L000000000001AAA';
const savedUri = Utils.joinPath(logs, `${id}.log`);
const orgId = '00D000000000000AAA' as OrgId;
const userId = '005000000000001AAA';
const developerConsoleLevelId = '7dl000000000002';
const activeFlag: TraceFlagItem = {
  id: '7tf000000000001AAA',
  logType: 'USER_DEBUG',
  tracedEntityId: userId.slice(0, 15),
  debugLevelName: 'Existing',
  expirationDate: new Date(60_000),
  isActive: true
};
const orgLog: ApexLogListItem = {
  Id: id,
  LogLength: 100,
  Operation: 'Example',
  StartTime: '2026-12-01T10:00:00Z',
  Status: 'Success'
};

const setupPanel = async (
  options: { connected?: boolean; isSaved?: boolean; traceFlags?: readonly TraceFlagItem[] } = {}
) => {
  const visibility = new vscode.EventEmitter<void>();
  const disposed = new vscode.EventEmitter<void>();
  const input = new vscode.EventEmitter<unknown>();
  const refresh = new vscode.EventEmitter<void>();
  const filesChanged = new vscode.EventEmitter<URI>();
  vi.mocked(vscode.workspace.createFileSystemWatcher).mockReturnValue({
    ignoreCreateEvents: false,
    ignoreChangeEvents: true,
    ignoreDeleteEvents: false,
    onDidChange: filesChanged.event,
    onDidCreate: filesChanged.event,
    onDidDelete: filesChanged.event,
    dispose: () => filesChanged.dispose()
  });
  const postMessage = vi.fn<(message: unknown) => Promise<boolean>>().mockResolvedValue(true);
  const update = vi.fn().mockResolvedValue(undefined);
  const view = {
    visible: true,
    onDidChangeVisibility: visibility.event,
    onDidDispose: disposed.event,
    webview: {
      postMessage,
      asWebviewUri: (uri: URI) => uri,
      onDidReceiveMessage: input.event,
      cspSource: 'test:'
    }
  };

  const listLogs = vi.fn<ApexLogService['Service']['listLogs']>(() => Effect.succeed([orgLog]));
  const getLogBody = vi.fn(() => Effect.succeed('log body'));
  const readDirectoryWithTypes = vi.fn<FsService['Service']['readDirectoryWithTypes']>(() =>
    Effect.succeed(options.isSaved ? [{ uri: savedUri, type: vscode.FileType.File }] : [])
  );
  const isFile = vi.fn(() => Effect.succeed(options.isSaved ?? false));
  const safeWriteFile = vi.fn(() => Effect.void);
  const showTextDocument = vi.fn(() => Effect.succeed({} as vscode.TextEditor));
  const targetOrgRef = Effect.runSync(
    SubscriptionRef.make<DefaultOrgInfo>(options.connected === false ? {} : { orgId, userId })
  );
  const getTraceFlags = vi.fn<TraceFlagService['Service']['getTraceFlags']>(() =>
    Effect.succeed([...(options.traceFlags ?? [])])
  );
  const getDebugLevels = vi.fn<TraceFlagService['Service']['getDebugLevels']>(() => Effect.succeed([]));
  const createDebugLevel = vi.fn<TraceFlagService['Service']['createDebugLevel']>(() =>
    Effect.succeed(developerConsoleLevelId)
  );
  const createTraceFlag = vi.fn<TraceFlagService['Service']['createTraceFlag']>(() => Effect.succeed(activeFlag.id));
  const updateTraceFlag = vi.fn<TraceFlagService['Service']['updateTraceFlag']>(() => Effect.void);
  const changeTraceFlagDebugLevel = vi.fn<TraceFlagService['Service']['changeTraceFlagDebugLevel']>(() => Effect.void);
  const settingsChanges = Effect.runSync(PubSub.sliding<vscode.ConfigurationChangeEvent>(1));
  const getDuration = vi.fn(() => Effect.succeed(30));
  const services = {
    ApexLogService,
    FsService,
    PromptService,
    SettingsChangePubSub,
    SettingsService,
    TargetOrgRef,
    TraceFlagService,
    WorkspaceService
  };
  const servicesApi = { v2: { services } } as unknown as SalesforceVSCodeServicesApiV2;
  const runtime = ManagedRuntime.make(TestClock.layer());
  const run = runtime.runPromise(
    runPanel(
      view as unknown as vscode.WebviewView,
      {
        extensionUri: workspace,
        workspaceState: { get: () => true, update }
      } as unknown as vscode.ExtensionContext,
      refresh.event
    ).pipe(
      Effect.provideService(ApexLogService, { listLogs, getLogBody } as unknown as ApexLogService['Service']),
      Effect.provideService(FsService, {
        readDirectoryWithTypes,
        isFile,
        safeWriteFile,
        showTextDocument
      } as unknown as FsService['Service']),
      Effect.provideService(TargetOrgRef, targetOrgRef),
      Effect.provideService(TraceFlagService, {
        getTraceFlags,
        getDebugLevels,
        createDebugLevel,
        createTraceFlag,
        updateTraceFlag,
        changeTraceFlagDebugLevel,
        traceFlagsChanged: Effect.runSync(PubSub.sliding<TraceFlagItem[]>(1))
      } as unknown as TraceFlagService['Service']),
      Effect.provideService(SettingsService, {
        getValueOrElse: getDuration
      } as unknown as SettingsService['Service']),
      Effect.provideService(SettingsChangePubSub, settingsChanges),
      Effect.provideService(PromptService, {
        considerUndefinedAsCancellation: <T>(value: T | undefined) =>
          value === undefined ? Effect.fail(new UserCancellationError({ message: 'Cancelled' })) : Effect.succeed(value)
      } as unknown as PromptService['Service']),
      Effect.provideService(TraceFlagsContentProviderService, {
        refresh: vi.fn()
      } as unknown as TraceFlagsContentProviderService['Service']),
      Effect.provideService(WorkspaceService, {
        getWorkspaceInfoOrThrow: () => Effect.succeed({ uri: workspace })
      } as unknown as WorkspaceService['Service']),
      Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(servicesApi) })
    )
  );
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ loading: false })));
  if (options.connected !== false) {
    await vi.waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'trace', available: true }))
    );
  }

  return {
    listLogs,
    getLogBody,
    isFile,
    safeWriteFile,
    showTextDocument,
    postMessage,
    update,
    setTraceDuration: (minutes: number) => {
      getDuration.mockReturnValue(Effect.succeed(minutes));
      return runtime.runPromise(
        PubSub.publish(settingsChanges, {
          affectsConfiguration: key => key === 'salesforcedx-vscode-apex-log.traceFlagsDefaultDurationMinutes'
        })
      );
    },
    getTraceFlags,
    getDebugLevels,
    createDebugLevel,
    createTraceFlag,
    updateTraceFlag,
    changeTraceFlagDebugLevel,
    manualRefresh: () => refresh.fire(),
    send: (message: unknown) => input.fire(message),
    trace: (request: unknown) => input.fire({ type: 'trace', target: `${orgId}:${userId}`, request }),
    setVisible: (visible: boolean) => {
      view.visible = visible;
      visibility.fire();
    },
    advance: (duration: Duration.Input = '2 seconds') => runtime.runPromise(TestClock.adjust(duration)),
    close: async () => {
      disposed.fire();
      await run;
      await runtime.dispose();
    }
  };
};

describe('Apex Debug Logs panel', () => {
  it('reveals the panel using the existing command', async () => {
    await Effect.runPromise(logViewCommand());
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('salesforce.apexDebugLogs.focus');
  });

  it('merges known IDs and orders org and saved-only entries by execution time', () => {
    const anonymous = {
      uri: Utils.joinPath(logs, 'execute-anonymous-2026-12-01T11-00-00', 'debug.log'),
      startTime: '2026-12-01T11:00:00Z',
      anonymousApex: true
    };
    const overlapping = { uri: savedUri, apexLogId: id.slice(0, 15) };
    const remote = { ...orgLog, Id: '07L000000000002AAA', StartTime: '2026-12-01T12:00:00Z' };
    expect(mergeLogs([overlapping, anonymous], [orgLog, remote])).toEqual([
      expect.objectContaining({ orgLog: remote }),
      expect.objectContaining({ savedLog: anonymous }),
      expect.objectContaining({ savedLog: overlapping, orgLog })
    ]);
  });

  it('polls only while visible and listening, and refreshes manually when paused', async () => {
    const panel = await setupPanel();
    try {
      expect(panel.listLogs).toHaveBeenCalledExactlyOnceWith();
      expect(panel.getTraceFlags).toHaveBeenCalledExactlyOnceWith();
      await panel.advance();
      expect(panel.listLogs).toHaveBeenCalledTimes(2);
      expect(panel.getTraceFlags).toHaveBeenCalledExactlyOnceWith();
      panel.send({ type: 'listen', enabled: false });
      await vi.waitFor(() => expect(panel.update).toHaveBeenCalledWith('apexLog.panel.liveUpdates', false));
      await panel.advance();
      expect(panel.listLogs).toHaveBeenCalledTimes(2);

      panel.manualRefresh();
      await vi.waitFor(() => expect(panel.listLogs).toHaveBeenCalledTimes(3));
      panel.send({ type: 'listen', enabled: true });
      await vi.waitFor(() => expect(panel.update).toHaveBeenCalledWith('apexLog.panel.liveUpdates', true));
      panel.setVisible(false);
      await panel.advance();
      expect(panel.listLogs).toHaveBeenCalledTimes(3);
      expect(panel.getLogBody).not.toHaveBeenCalled();
    } finally {
      await panel.close();
    }
  });

  it('opens saved workspace logs when the org is disconnected', async () => {
    const panel = await setupPanel({ connected: false, isSaved: true });
    try {
      expect(panel.listLogs).not.toHaveBeenCalled();
      expect(panel.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'Connect an org to see its debug logs',
          rows: [expect.objectContaining({ availability: 'Saved' })]
        })
      );
      panel.send({ type: 'open', key: id.slice(0, 15) });
      await vi.waitFor(() => expect(panel.showTextDocument).toHaveBeenCalledWith(savedUri));
      expect(panel.getLogBody).not.toHaveBeenCalled();
    } finally {
      await panel.close();
    }
  });

  it('uses an existing current-user trace and extends its expiration while live updates are off', async () => {
    const panel = await setupPanel({ traceFlags: [activeFlag] });
    try {
      expect(panel.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'trace',
          flag: { id: activeFlag.id, expiration: 60_000, debugLevel: 'Existing' },
          durationHint: 'Add 30 minutes to the current trace.'
        })
      );
      await panel.setTraceDuration(15);
      await vi.waitFor(() =>
        expect(panel.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'trace', durationHint: 'Add 15 minutes to the current trace.' })
        )
      );
      expect(panel.getTraceFlags).toHaveBeenCalledExactlyOnceWith();
      panel.send({ type: 'listen', enabled: false });
      await vi.waitFor(() => expect(panel.update).toHaveBeenCalledWith('apexLog.panel.liveUpdates', false));
      panel.trace({ action: 'start' });
      await vi.waitFor(() => expect(panel.postMessage).toHaveBeenCalledWith({ type: 'trace-complete' }));
      expect(panel.getDebugLevels).not.toHaveBeenCalled();
      expect(panel.createDebugLevel).not.toHaveBeenCalled();
      expect(panel.createTraceFlag).not.toHaveBeenCalled();
      expect(panel.updateTraceFlag).not.toHaveBeenCalled();

      panel.trace({ action: 'extend', traceFlagId: activeFlag.id });
      await vi.waitFor(() =>
        expect(panel.updateTraceFlag).toHaveBeenCalledWith(activeFlag.id, {
          expirationDate: new Date(16 * 60_000)
        })
      );
      await panel.advance();
      expect(panel.listLogs).toHaveBeenCalledExactlyOnceWith();
    } finally {
      await panel.close();
    }
  });

  it('starts a new trace with Developer Console levels after a trace expires', async () => {
    const panel = await setupPanel({ traceFlags: [activeFlag] });
    try {
      panel.send({ type: 'listen', enabled: false });
      await vi.waitFor(() => expect(panel.update).toHaveBeenCalledWith('apexLog.panel.liveUpdates', false));
      await panel.advance('1 minute');
      expect(panel.postMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: 'trace',
          available: true,
          flag: undefined,
          durationHint: 'Trace your activity for 30 minutes.'
        })
      );
      panel.getDebugLevels.mockReturnValue(Effect.succeed([debugLevel]));
      panel.trace({ action: 'start' });
      await vi.waitFor(() =>
        expect(panel.createTraceFlag).toHaveBeenCalledWith(userId, developerConsoleLevelId, expect.anything())
      );
      expect(panel.createDebugLevel).toHaveBeenCalledExactlyOnceWith({
        DeveloperName: 'SFDC_DevConsole',
        MasterLabel: 'SFDC_DevConsole',
        ApexCode: 'FINEST',
        ApexProfiling: 'INFO',
        Callout: 'INFO',
        DataAccess: 'INFO',
        Database: 'INFO',
        Nba: 'INFO',
        System: 'DEBUG',
        Validation: 'INFO',
        Visualforce: 'FINER',
        Wave: 'INFO',
        Workflow: 'INFO'
      });
      expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
    } finally {
      await panel.close();
    }
  });

  it.each([false, true])(
    'reuses the org profile if it already exists or is created concurrently (%s)',
    async concurrent => {
      const panel = await setupPanel();
      try {
        const developerConsoleLevel = { ...debugLevel, id: developerConsoleLevelId, developerName: 'SFDC_DevConsole' };
        panel.getDebugLevels.mockReturnValue(Effect.succeed([debugLevel, developerConsoleLevel]));
        if (concurrent) {
          panel.getDebugLevels.mockReturnValueOnce(Effect.succeed([debugLevel]));
          panel.createDebugLevel.mockReturnValueOnce(
            Effect.fail(new DebugLevelCreateError({ message: 'A DebugLevel with this name already exists' }))
          );
        }
        panel.trace({ action: 'start' });
        await vi.waitFor(() =>
          expect(panel.createTraceFlag).toHaveBeenCalledExactlyOnceWith(
            userId,
            developerConsoleLevel.id,
            expect.anything()
          )
        );
        expect(panel.createDebugLevel).toHaveBeenCalledTimes(concurrent ? 1 : 0);
        expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
      } finally {
        await panel.close();
      }
    }
  );

  it('reassigns the debug level on the active trace through the existing picker', async () => {
    const panel = await setupPanel({ traceFlags: [activeFlag] });
    try {
      panel.getDebugLevels.mockReturnValue(Effect.succeed([debugLevel]));
      vi.mocked(vscode.window.showQuickPick).mockImplementationOnce(
        async items => ((await items) as readonly vscode.QuickPickItem[])[0]
      );
      panel.trace({ action: 'changeLevel', traceFlagId: activeFlag.id });
      await vi.waitFor(() =>
        expect(panel.changeTraceFlagDebugLevel).toHaveBeenCalledWith(activeFlag.id, debugLevel.id)
      );
      expect(panel.updateTraceFlag).not.toHaveBeenCalled();
    } finally {
      await panel.close();
    }
  });

  it.each([true, false])('checks whether the file exists at the moment it is opened (%s)', async exists => {
    const panel = await setupPanel();
    try {
      expect(panel.getLogBody).not.toHaveBeenCalled();
      panel.isFile.mockReturnValue(Effect.succeed(exists));
      panel.send({ type: 'open', key: id.slice(0, 15) });
      await vi.waitFor(() => expect(panel.showTextDocument).toHaveBeenCalledWith(savedUri));
      if (exists) {
        expect(panel.getLogBody).not.toHaveBeenCalled();
        expect(panel.safeWriteFile).not.toHaveBeenCalled();
      } else {
        expect(panel.getLogBody).toHaveBeenCalledExactlyOnceWith(id);
        expect(panel.safeWriteFile).toHaveBeenCalledExactlyOnceWith(savedUri, 'log body');
      }
    } finally {
      await panel.close();
    }
  });
});
