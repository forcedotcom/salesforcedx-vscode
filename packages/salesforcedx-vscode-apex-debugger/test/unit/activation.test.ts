/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Mock as VitestMock } from 'vitest';
import { closeExtensionScope, ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { EXCEPTION_BREAKPOINT_BREAK_MODE_ALWAYS, HOTSWAP_REQUEST } from '@salesforce/salesforcedx-apex-debugger';
import {
  FileChangePubSub,
  NotificationModeService,
  PromptService,
  UserCancellationError,
  type FileChangeEvent,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import {
  activateEffect,
  deactivateEffect,
  getExceptionBreakpointCache,
  type ExceptionBreakpointItem
} from '../../src/index';

const registerCommandWithRuntime = vi.fn();
const fileChanges = Effect.runSync(PubSub.unbounded<FileChangeEvent>());
const promptService = {
  considerUndefinedAsCancellation: <T>(value: T | undefined) =>
    value === undefined ? Effect.fail(new UserCancellationError({ message: 'User canceled' })) : Effect.succeed(value)
} as unknown as PromptService['Service'];
const notificationMode = {
  getProgressLocation: () => Effect.succeed(vscode.ProgressLocation.Notification),
  showSuccessNotification: () => Effect.void
} as unknown as NotificationModeService['Service'];

const extensionProviderLayer = () =>
  Layer.mergeAll(
    Layer.succeed(ExtensionProviderService, {
      getServicesApi: Effect.succeed({
        v2: {
          services: {
            FileChangePubSub,
            PromptService,
            registerCommandWithRuntime: () => registerCommandWithRuntime,
            NotificationModeService
          }
        }
      } as unknown as SalesforceVSCodeServicesApiV2)
    } as unknown as ExtensionProviderService['Service']),
    Layer.succeed(FileChangePubSub, fileChanges),
    Layer.succeed(PromptService, promptService),
    Layer.succeed(NotificationModeService, notificationMode)
  );

const extensionContext = { subscriptions: { push: vi.fn() } } as unknown as vscode.ExtensionContext;
const runActivate = () =>
  Effect.runPromise(
    activateEffect(extensionContext).pipe(Effect.provide(extensionProviderLayer())) as Effect.Effect<
      void,
      unknown,
      never
    >
  );

const runExceptionBreakpointCommand = async () => {
  await runActivate();
  const command = registerCommandWithRuntime.mock.calls.find(
    ([commandId]) => commandId === 'sf.debug.exception.breakpoint'
  )?.[1] as () => Effect.Effect<void, unknown, ExtensionProviderService>;
  return Effect.runPromiseExit(
    command().pipe(Effect.provide(extensionProviderLayer())) as Effect.Effect<void, unknown, never>
  );
};

describe('activateEffect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getExceptionBreakpointCache().clear();
    registerCommandWithRuntime.mockReturnValue(Effect.void);
    // registerCommands/registerDebugHandlers touch vscode.debug (absent from the shared mock) and
    // Disposable.from; stub just enough for the Effect.sync registration block to run.
    (vscode as unknown as { debug: Record<string, VitestMock> }).debug = {
      onDidReceiveDebugSessionCustomEvent: vi.fn(),
      onDidStartDebugSession: vi.fn(),
      registerDebugConfigurationProvider: vi.fn()
    };
    (vscode.Disposable as unknown as { from: VitestMock }).from = vi.fn();
    (vscode.extensions.getExtension as VitestMock).mockReturnValue({
      isActive: true,
      exports: {
        getLineBreakpointInfo: vi.fn().mockResolvedValue([]),
        getExceptionBreakpointInfo: vi.fn().mockResolvedValue([
          {
            label: 'System.Exception',
            typeref: 'System.Exception',
            breakMode: 'never'
          }
        ]),
        languageClientManager: {
          getClientInstance: () => undefined,
          getStatus: () => ({ isReady: () => true, failedToInitialize: () => false, getStatusMessage: () => '' })
        }
      }
    });
  });

  afterEach(() => Effect.runPromise(closeExtensionScope()));

  it('registers the Effect-based commands', async () => {
    await runActivate();

    expect(registerCommandWithRuntime).toHaveBeenCalledWith('sf.debug.exception.breakpoint', expect.anything());
    expect(registerCommandWithRuntime).toHaveBeenCalledWith('sf.debugger.stop', expect.anything());
    expect(registerCommandWithRuntime).toHaveBeenCalledWith('sf.debug.isv.bootstrap', expect.anything());
  });

  describe('workspace file events', () => {
    const customRequest = vi.fn().mockResolvedValue(undefined);
    const publishFileChanges = (type: FileChangeEvent['type'], ...names: string[]) =>
      PubSub.publishAll(
        fileChanges,
        names.map(name => ({ type, uri: URI.file(`/project/${name}`) }))
      ).pipe(Effect.andThen(Effect.yieldNow), Effect.runPromise);

    beforeEach(() => {
      Object.defineProperty(vscode.debug, 'activeDebugSession', { value: { customRequest } });
    });

    it.each(['create', 'change', 'delete'] as const)('only notifies for Apex source on %s', async type => {
      await runActivate();

      await publishFileChanges(type, 'Example.cls-meta.xml', 'Example.trigger-meta.xml', 'Example.js');
      expect(customRequest).not.toHaveBeenCalled();

      await publishFileChanges(type, 'Example.cls', 'Example.trigger');
      expect(customRequest.mock.calls).toEqual([[HOTSWAP_REQUEST], [HOTSWAP_REQUEST]]);
    });

    it('stops notifying the active session on deactivation', async () => {
      await runActivate();
      await publishFileChanges('change', 'Example.cls');
      expect(customRequest).toHaveBeenCalledExactlyOnceWith(HOTSWAP_REQUEST);

      await Effect.runPromise(deactivateEffect());
      await publishFileChanges('change', 'Example.cls');

      expect(customRequest).toHaveBeenCalledExactlyOnceWith(HOTSWAP_REQUEST);
    });
  });

  it('fails with UserCancellationError when exception selection is dismissed', async () => {
    (vscode.window.showQuickPick as VitestMock).mockResolvedValue(undefined);

    const exit = await runExceptionBreakpointCommand();

    if (Exit.isFailure(exit)) expect(JSON.stringify(exit.cause)).toContain('UserCancellationError');
  });

  it('fails with UserCancellationError when break mode selection is dismissed', async () => {
    (vscode.window.showQuickPick as VitestMock)
      .mockResolvedValueOnce({ label: 'System.Exception', typeref: 'System.Exception', breakMode: 'never' })
      .mockResolvedValueOnce(undefined);

    const exit = await runExceptionBreakpointCommand();

    if (Exit.isFailure(exit)) expect(JSON.stringify(exit.cause)).toContain('UserCancellationError');
  });

  it('updates the breakpoint for successful selections', async () => {
    const selectedException: ExceptionBreakpointItem = {
      label: 'System.Exception',
      typeref: 'System.Exception',
      breakMode: 'never'
    };
    (vscode.window.showQuickPick as VitestMock)
      .mockResolvedValueOnce(selectedException)
      .mockResolvedValueOnce({ label: 'Always', breakMode: EXCEPTION_BREAKPOINT_BREAK_MODE_ALWAYS });

    const exit = await runExceptionBreakpointCommand();

    expect(Exit.isSuccess(exit)).toBe(true);
    expect(getExceptionBreakpointCache().get('System.Exception')).toMatchObject({
      breakMode: EXCEPTION_BREAKPOINT_BREAK_MODE_ALWAYS
    });
  });
});
