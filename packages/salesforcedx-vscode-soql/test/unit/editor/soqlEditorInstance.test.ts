/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

const mockRunPromise = vi.fn();
const mockRunFork = vi.fn();
vi.mock('../../../src/services/extensionProvider', () => ({
  getSoqlRuntime: () => ({ runFork: mockRunFork, runPromise: mockRunPromise })
}));
vi.mock('../../../src/services/org', () => ({ isDefaultOrgSet: () => Promise.resolve(true) }));

import type { Mock as VitestMock } from 'vitest';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import {
  ChannelService,
  type DefaultOrgInfo,
  NotificationModeService,
  PromptService,
  QueryService,
  SettingsService,
  TargetOrgRef
} from '@salesforce/vscode-services/v2';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import * as queryPlan from '../../../src/commands/queryPlan';
import { SOQLEditorInstance } from '../../../src/editor/soqlEditorInstance';

describe('SOQL Builder Run Query', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends prepared SOQL while leaving header comments in the document', async () => {
    const text = '// header\nSELECT Id FROM Account;';
    const document = { getText: vi.fn(() => text) } as unknown as vscode.TextDocument;
    const query = vi.fn((_options: unknown, _recordSchema: unknown) =>
      Effect.succeed({ totalSize: 0, records: Stream.empty })
    );
    const servicesApi = {
      v2: {
        services: { ChannelService, NotificationModeService, PromptService, QueryService, SettingsService }
      }
    };
    const serviceValues = {
      channel: { appendToChannel: () => Effect.void } as unknown as ChannelService['Service'],
      settings: { getValue: () => Effect.succeed(50) } as unknown as SettingsService['Service'],
      notificationMode: {
        getProgressLocation: () => Effect.succeed(vscode.ProgressLocation.Notification)
      } as unknown as NotificationModeService['Service'],
      prompt: {
        withProgress:
          () =>
          <A, E, R>(self: Effect.Effect<A, E, R>) =>
            self
      } as unknown as PromptService['Service'],
      query: { query } as unknown as QueryService['Service']
    };
    (vscode.extensions.getExtension as VitestMock).mockReturnValue({ isActive: true, exports: servicesApi });
    (vscode.window.withProgress as VitestMock).mockImplementation((_options: unknown, run: () => Promise<unknown>) =>
      run()
    );
    (vscode.workspace.onDidChangeTextDocument as VitestMock) = vi.fn();
    (vscode.workspace.applyEdit as VitestMock) = vi.fn();
    mockRunPromise.mockImplementation(effect =>
      Effect.runPromise(
        effect.pipe(
          Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(servicesApi as never) }),
          Effect.provideService(ChannelService, serviceValues.channel),
          Effect.provideService(SettingsService, serviceValues.settings),
          Effect.provideService(NotificationModeService, serviceValues.notificationMode),
          Effect.provideService(PromptService, serviceValues.prompt),
          Effect.provideService(QueryService, serviceValues.query)
        )
      )
    );
    const webviewPanel = {
      webview: { postMessage: vi.fn().mockResolvedValue(true) },
      onDidDispose: vi.fn()
    } as unknown as vscode.WebviewPanel;
    const instance = new SOQLEditorInstance(document, webviewPanel, {} as vscode.CancellationToken);
    vi.spyOn(
      instance as unknown as { openQueryDataView: (data: unknown) => Promise<void> },
      'openQueryDataView'
    ).mockResolvedValue(undefined);

    await Effect.runPromise(
      instance['handleMessageEffect']({ type: 'run_query', payload: undefined as never }).pipe(
        Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(servicesApi as never) })
      ) as Effect.Effect<unknown, unknown>
    );

    expect(query).toHaveBeenCalledWith({ soql: 'SELECT Id FROM Account', scanAll: false }, expect.anything());
    expect(document.getText()).toBe(text);
    expect(vscode.workspace.applyEdit).not.toHaveBeenCalled();
  });

  it('passes prepared SOQL to the Builder query plan', async () => {
    const executeQueryPlan = vi.spyOn(queryPlan, 'executeQueryPlan').mockImplementation(() => Effect.void as never);
    const document = { getText: () => '// header\nSELECT Id FROM Account;' } as vscode.TextDocument;
    const webviewPanel = {
      webview: { postMessage: vi.fn().mockResolvedValue(true) },
      onDidDispose: vi.fn()
    } as unknown as vscode.WebviewPanel;
    (vscode.workspace.onDidChangeTextDocument as VitestMock) = vi.fn();
    mockRunPromise.mockImplementation(effect => Effect.runPromise(effect));
    const instance = new SOQLEditorInstance(document, webviewPanel, {} as vscode.CancellationToken);

    await Effect.runPromise(
      instance['handleMessageEffect']({ type: 'get_query_plan', payload: undefined as never }) as Effect.Effect<
        unknown,
        unknown
      >
    );

    expect(executeQueryPlan).toHaveBeenCalledWith('SELECT Id FROM Account');
  });
});

describe('SOQL editor document changes', () => {
  const getText = vi.fn<vscode.TextDocument['getText']>();
  const uri = URI.file('/query.soql');
  const document: vscode.TextDocument = {
    uri,
    fileName: uri.fsPath,
    encoding: 'utf8',
    isUntitled: false,
    languageId: 'soql',
    version: 1,
    isDirty: false,
    isClosed: false,
    eol: 1, // EndOfLine.LF is not exported by the shared VS Code mock.
    lineCount: 1,
    getText,
    save: vi.fn<vscode.TextDocument['save']>(),
    lineAt: vi.fn<() => vscode.TextLine>(),
    offsetAt: vi.fn<vscode.TextDocument['offsetAt']>(),
    positionAt: vi.fn<vscode.TextDocument['positionAt']>(),
    getWordRangeAtPosition: vi.fn<vscode.TextDocument['getWordRangeAtPosition']>(),
    validateRange: range => range,
    validatePosition: position => position
  };
  const documentChange: vscode.TextDocumentChangeEvent = { document, contentChanges: [], reason: undefined };
  const postMessage = vi.fn<vscode.Webview['postMessage']>();
  let documentChanges: vscode.EventEmitter<vscode.TextDocumentChangeEvent>;
  let panelDisposal: vscode.EventEmitter<void>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    postMessage.mockResolvedValue(true);
    documentChanges = new vscode.EventEmitter();
    panelDisposal = new vscode.EventEmitter();
    (vscode.workspace.onDidChangeTextDocument as VitestMock) = vi.fn(documentChanges.event);
    const targetOrgRef = Effect.runSync(SubscriptionRef.make<DefaultOrgInfo>({}));
    const servicesApi = { v2: { services: { TargetOrgRef } } };
    mockRunFork.mockImplementation(
      (effect: Effect.Effect<unknown, unknown, ExtensionProviderService | TargetOrgRef>, options: Effect.RunOptions) =>
        Effect.runFork(
          effect.pipe(
            Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(servicesApi as never) }),
            Effect.provideService(TargetOrgRef, targetOrgRef)
          ),
          options
        )
    );
    const webviewPanel: vscode.WebviewPanel = {
      viewType: 'soql',
      title: 'SOQL Builder',
      options: {},
      viewColumn: vscode.ViewColumn.One,
      active: true,
      visible: true,
      webview: {
        options: {},
        html: '<html></html>',
        cspSource: 'vscode-csp',
        onDidReceiveMessage: vi.fn<vscode.Webview['onDidReceiveMessage']>(),
        asWebviewUri: resource => resource,
        postMessage
      },
      onDidChangeViewState: vi.fn<vscode.WebviewPanel['onDidChangeViewState']>(),
      onDidDispose: panelDisposal.event,
      reveal: vi.fn<vscode.WebviewPanel['reveal']>(),
      dispose: () => panelDisposal.fire()
    };
    new SOQLEditorInstance(document, webviewPanel, new vscode.CancellationTokenSource().token);
    await vi.advanceTimersByTimeAsync(0);
    postMessage.mockClear();
  });

  afterEach(() => {
    panelDisposal.fire();
    panelDisposal.dispose();
    documentChanges.dispose();
    mockRunFork.mockReset();
    vi.useRealTimers();
  });

  it('posts the latest query after 1000 ms without changes', async () => {
    getText.mockReturnValue('SELECT Id FROM Account');
    documentChanges.fire(documentChange);
    await vi.advanceTimersByTimeAsync(600);

    const latestQuery = 'SELECT Id, Name FROM Account';
    getText.mockReturnValue(latestQuery);
    documentChanges.fire(documentChange);
    await vi.advanceTimersByTimeAsync(999);
    expect(postMessage).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'text_soql_changed', payload: latestQuery });
  });

  it('cancels a pending update when the editor is disposed', async () => {
    getText.mockReturnValue('SELECT Id FROM Account');
    documentChanges.fire(documentChange);
    await vi.advanceTimersByTimeAsync(500);

    panelDisposal.fire();
    await vi.advanceTimersByTimeAsync(1000);
    expect(postMessage).not.toHaveBeenCalled();
  });
});
