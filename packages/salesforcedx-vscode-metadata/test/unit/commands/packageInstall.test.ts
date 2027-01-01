/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Mock as VitestMock } from 'vitest';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Fiber from 'effect/Fiber';
import * as Stream from 'effect/Stream';
import * as TestClock from 'effect/testing/TestClock';
import * as vscode from 'vscode';
import { PackageInstallRequestRow, packageInstallCommand } from '../../../src/commands/packageInstall';
import { nls } from '../../../src/messages';
import {
  ConnectionService,
  NotificationModeService,
  PromptService,
  QueryService
} from '@salesforce/vscode-services/v2';

class UserCancellationError extends Schema.TaggedError<UserCancellationError>()('UserCancellationError', {}) {}

describe('packageInstallCommand package ID validation', () => {
  it('retries transient status query and stream failures before polling nonterminal status', async () => {
    (vscode.window.showInputBox as VitestMock).mockResolvedValueOnce('04t000000000000').mockResolvedValueOnce('');
    (vscode.window.showQuickPick as VitestMock).mockResolvedValueOnce(nls.localize('package_install_poll_yes'));
    const query = vi
      .fn()
      .mockReturnValueOnce(Effect.succeed({ totalSize: 1 }))
      .mockReturnValueOnce(Effect.fail(new Error('transient query failure')))
      .mockReturnValueOnce(Effect.succeed({ records: Stream.fail(new Error('transient stream failure')) }))
      .mockReturnValueOnce(Effect.succeed({ records: Stream.make({ Id: 'request', Status: 'IN_PROGRESS' }) }))
      .mockReturnValueOnce(Effect.succeed({ records: Stream.make({ Id: 'request', Status: 'SUCCESS' }) }));
    const showSuccessNotification = vi.fn(() => Effect.void);
    const identityProgress =
      () =>
      <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect;
    const command = packageInstallCommand().pipe(
      Effect.provideService(ExtensionProviderService, {
        getServicesApi: Effect.succeed({
          v2: { services: { QueryService, ConnectionService, NotificationModeService, PromptService } }
        })
      } as unknown as ExtensionProviderService['Service']),
      Effect.provideService(QueryService, { query } as unknown as QueryService['Service']),
      Effect.provideService(ConnectionService, {
        getConnection: () => Effect.succeed({ tooling: { create: async () => ({ success: true, id: 'request' }) } })
      } as unknown as ConnectionService['Service']),
      Effect.provideService(NotificationModeService, {
        getProgressLocation: () => Effect.succeed(vscode.ProgressLocation.Notification),
        showSuccessNotification
      } as unknown as NotificationModeService['Service']),
      Effect.provideService(PromptService, {
        considerUndefinedAsCancellation: Effect.succeed,
        withProgress: identityProgress,
        withCancellableProgress: identityProgress
      } as unknown as PromptService['Service'])
    ) as Effect.Effect<void, unknown>;
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(command);
        yield* TestClock.adjust('200 seconds');
        yield* Fiber.join(fiber);
      }).pipe(Effect.provide(TestClock.layer()))
    );
    expect(query).toHaveBeenCalledTimes(5);
    expect(showSuccessNotification).toHaveBeenCalledWith(
      expect.any(String),
      nls.localize('package_install_succeeded_message', '04t000000000000')
    );
  });

  it('decodes a successful install row with nullable Errors', async () => {
    const row = await Effect.runPromise(
      Schema.decodeUnknownEffect(PackageInstallRequestRow)({ Id: '0Hf000000000001', Status: 'SUCCESS', Errors: null })
    );

    expect(row.Errors).toBeNull();
  });

  it('accepts valid package IDs and empty input and rejects malformed IDs', async () => {
    const showInputBox = vscode.window.showInputBox as VitestMock;
    showInputBox.mockResolvedValueOnce(undefined);
    const notificationMode = {
      getProgressLocation: () => Effect.succeed(vscode.ProgressLocation.Notification),
      showSuccessNotification: () => Effect.void
    } as unknown as NotificationModeService['Service'];
    const promptService = {
      considerUndefinedAsCancellation: <T>(value: T | undefined) =>
        value === undefined ? Effect.fail(new UserCancellationError({})) : Effect.succeed(value)
    } as unknown as PromptService['Service'];

    await Effect.runPromiseExit(
      packageInstallCommand().pipe(
        Effect.provideService(ExtensionProviderService, {
          getServicesApi: Effect.succeed({
            v2: { services: { NotificationModeService, PromptService, UserCancellationError } }
          })
        } as unknown as ExtensionProviderService['Service']),
        Effect.provideService(NotificationModeService, notificationMode),
        Effect.provideService(PromptService, promptService)
      ) as Effect.Effect<void, unknown, never>
    );

    const validatePackageId = showInputBox.mock.calls[0][0]?.validateInput?.bind(undefined);
    ['', '04t6A000002zgKS', '04t6A000002zgKSQAY'].forEach(value => expect(validatePackageId?.(value)).toBeUndefined());
    [
      '05t000000000000',
      '04T6A000002zgKS',
      '04t00000000000',
      '04t00000000000000',
      '04t00000000000!',
      '04t6A000002zgKSqay'
    ].forEach(value => expect(validatePackageId?.(value)).toBe(nls.localize('package_install_id_validation')));
  });
});
