/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  ApexLogService,
  FsService,
  TargetOrgRef,
  WorkspaceService,
  type ApexLogListItem,
  type DefaultOrgInfo,
  type OrgId,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as TestClock from 'effect/testing/TestClock';
import * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { mergeLogs } from '../../../src/logs/logEntries';
import { logViewCommand, runPanel } from '../../../src/logs/panel/logPanel';

const workspace = URI.parse('memfs:/project');
const logs = Utils.joinPath(workspace, '.sfdx', 'tools', 'debug', 'logs');
const id = '07L000000000001AAA';
const savedUri = Utils.joinPath(logs, `${id}.log`);
const orgLog: ApexLogListItem = {
  Id: id,
  LogLength: 100,
  Operation: 'Example',
  StartTime: '2026-12-01T10:00:00Z',
  Status: 'Success'
};

const setupPanel = async (options: { connected?: boolean; isSaved?: boolean } = {}) => {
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
    SubscriptionRef.make<DefaultOrgInfo>(options.connected === false ? {} : { orgId: '00D000000000000AAA' as OrgId })
  );
  const services = { ApexLogService, FsService, TargetOrgRef, WorkspaceService };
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
      Effect.provideService(WorkspaceService, {
        getWorkspaceInfoOrThrow: () => Effect.succeed({ uri: workspace })
      } as unknown as WorkspaceService['Service']),
      Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(servicesApi) })
    )
  );
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ loading: false })));

  return {
    listLogs,
    getLogBody,
    isFile,
    safeWriteFile,
    showTextDocument,
    postMessage,
    update,
    manualRefresh: () => refresh.fire(),
    send: (message: unknown) => input.fire(message),
    setVisible: (visible: boolean) => {
      view.visible = visible;
      visibility.fire();
    },
    advance: () => runtime.runPromise(TestClock.adjust('2 seconds')),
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
      await panel.advance();
      expect(panel.listLogs).toHaveBeenCalledTimes(2);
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

  it('lists workspace logs without querying when the org is disconnected', async () => {
    const panel = await setupPanel({ connected: false, isSaved: true });
    try {
      expect(panel.listLogs).not.toHaveBeenCalled();
      expect(panel.postMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: 'Connect an org to see its debug logs',
          rows: [expect.objectContaining({ availability: 'Saved' })]
        })
      );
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
