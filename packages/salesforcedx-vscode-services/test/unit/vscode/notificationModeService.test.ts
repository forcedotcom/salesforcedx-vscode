/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { ChannelService, NotificationModeService } from '@salesforce/vscode-services/v2';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import * as TestClock from 'effect/testing/TestClock';
import * as vscode from 'vscode';
import { test, type MockInstance } from 'vitest';
import { makeChannelServiceLayer } from '../../../src/vscode/channelService.js';
import { makeNotificationModeServiceLayer } from '../../../src/vscode/notificationModeService.js';
import { getInternalMode, normalizeToInternal } from '../../../src/vscode/notificationModes.js';

type Explicit = {
  readonly globalValue?: unknown;
  readonly workspaceValue?: unknown;
  readonly workspaceFolderValue?: unknown;
  readonly defaultValue?: unknown;
};
const setConfig = (values: {
  readonly command?: Explicit;
  readonly extension?: Explicit;
  readonly global?: unknown;
}) => {
  vi.spyOn(vscode.workspace, 'getConfiguration').mockImplementation(
    section =>
      ({
        inspect: () =>
          section === 'ext.commandLevelNotifications'
            ? { key: 'command', ...values.command }
            : { key: 'extension', ...values.extension },
        get: () => values.global,
        has: () => false,
        update: () => Promise.resolve()
      }) as unknown as vscode.WorkspaceConfiguration
  );
};
const callbacks = new Map<string, Parameters<typeof vscode.commands.registerCommand>[1]>();
const disposedCommands: string[] = [];
const item = {
  name: '',
  text: '',
  command: undefined as string | undefined,
  show: vi.fn(),
  hide: vi.fn(),
  dispose: vi.fn()
};
let information: MockInstance;
let errorToast: MockInstance;
beforeEach(() => {
  callbacks.clear();
  disposedCommands.length = 0;
  item.name = '';
  item.text = '';
  item.command = undefined;
  item.show.mockReset();
  item.hide.mockReset();
  item.dispose.mockReset();
  const createItem: MockInstance = vi.mocked(vscode.window.createStatusBarItem);
  createItem.mockReturnValue(item);
  vi.mocked(vscode.commands.registerCommand).mockImplementation((id, callback) => {
    callbacks.set(id, callback);
    return {
      dispose: () => {
        callbacks.delete(id);
        disposedCommands.push(id);
      }
    };
  });
  information = vi.spyOn(vscode.window, 'showInformationMessage').mockResolvedValue(undefined);
  errorToast = vi.spyOn(vscode.window, 'showErrorMessage').mockResolvedValue(undefined);
  setConfig({ global: 'progressToastSuccessToast' });
});
afterEach(() => vi.restoreAllMocks());
const notificationLayer = makeNotificationModeServiceLayer('ext', 'fixture.status', 'Fixture status');
const clockWithSleep = (sleep: Clock.Clock['sleep']): Clock.Clock => {
  const live = Context.get(Context.empty(), Clock.Clock);
  return {
    currentTimeMillisUnsafe: () => live.currentTimeMillisUnsafe(),
    currentTimeMillis: live.currentTimeMillis,
    currentTimeNanosUnsafe: () => live.currentTimeNanosUnsafe(),
    currentTimeNanos: live.currentTimeNanos,
    monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: live.monotonicTimeNanos,
    sleep
  };
};

test.each([
  ['progressToastSuccessToast', 'progressToastSuccessToast'],
  ['progressToastSuccessOff', 'progressToastSuccessOff'],
  ['progressStatusBarSuccessStatusBar', 'progressStatusBarSuccessStatusBar'],
  ['progressStatusBarSuccessOff', 'progressStatusBarSuccessOff'],
  ['progressToast', 'progressToastSuccessOff'],
  ['progressStatusBar', 'progressStatusBarSuccessOff'],
  ['successToast', 'progressToastSuccessToast'],
  ['successStatusBar', 'progressStatusBarSuccessStatusBar'],
  ['successOff', 'progressToastSuccessOff']
] as const)('normalizes %s without changing its progress/success meaning', (raw, expected) => {
  expect(normalizeToInternal(raw)).toBe(expected);
});

test.each([
  [
    {
      command: { globalValue: 'progressToast', workspaceValue: 'successStatusBar', workspaceFolderValue: 'successOff' },
      extension: { globalValue: 'progressStatusBarSuccessStatusBar' }
    },
    'progressToastSuccessOff'
  ],
  [
    { command: { globalValue: 'progressToast', workspaceValue: 'successStatusBar' } },
    'progressStatusBarSuccessStatusBar'
  ],
  [{ command: { globalValue: 'successToast' } }, 'progressToastSuccessToast'],
  [
    { command: { defaultValue: 'successOff' }, extension: { globalValue: 'progressStatusBarSuccessStatusBar' } },
    'progressStatusBarSuccessStatusBar'
  ],
  [
    {
      command: { workspaceFolderValue: 'invalid', globalValue: 'successOff' },
      extension: { globalValue: 'progressStatusBarSuccessOff' }
    },
    'progressStatusBarSuccessOff'
  ],
  [
    { extension: { workspaceFolderValue: 'progressStatusBarSuccessOff', workspaceValue: 'progressToastSuccessOff' } },
    'progressStatusBarSuccessOff'
  ],
  [
    { extension: { workspaceValue: 'progressToastSuccessOff', globalValue: 'progressStatusBarSuccessStatusBar' } },
    'progressToastSuccessOff'
  ],
  [
    {
      extension: { workspaceFolderValue: 'invalid', globalValue: 'progressToastSuccessOff' },
      global: 'progressStatusBarSuccessStatusBar'
    },
    'progressStatusBarSuccessStatusBar'
  ],
  [
    {
      command: { globalValue: 'invalid' },
      extension: { globalValue: 'successOff' },
      global: 'progressStatusBarSuccessOff'
    },
    'progressStatusBarSuccessOff'
  ],
  [{ global: 'invalid' }, 'progressToastSuccessToast'],
  [{ global: 'successOff' }, 'progressToastSuccessToast']
] as const)('preserves explicit setting precedence %#', (config, expected) => {
  setConfig(config);
  expect(getInternalMode('ext', 'ext.commandLevelNotifications', 'Command')).toBe(expected);
});

it.layer(notificationLayer, { buildPerTest: true })(effectTest => {
  effectTest.effect.each([
    ['progressToastSuccessOff', vscode.ProgressLocation.Notification, 'toast'],
    ['progressStatusBarSuccessOff', vscode.ProgressLocation.Window, 'status']
  ] as const)('force-show upgrades %s without changing progress placement', ([mode, location, visible], { expect }) =>
    Effect.gen(function* () {
      setConfig({ extension: { globalValue: mode } });
      const service = yield* NotificationModeService;
      expect(yield* service.getProgressLocation('Command')).toBe(location);
      yield* service.showSuccessNotification('Command', 'hidden');
      expect(information).not.toHaveBeenCalled();
      expect(item.show).not.toHaveBeenCalled();
      yield* service.showSuccessNotification('Command', 'forced', true);
      if (visible === 'toast') expect(information).toHaveBeenCalledWith('forced');
      else expect(item.text).toBe('$(check) forced');
    })
  );

  effectTest.effect('returns without awaiting an action-free toast or a pending action selection', ({ expect }) =>
    Effect.gen(function* () {
      information.mockReturnValue(new Promise(() => {}));
      const service = yield* NotificationModeService;
      yield* service.showSuccessNotification('Command', 'first');
      const action = vi.fn();
      yield* service.showSuccessNotification('Command', 'second', false, [{ label: 'Open', run: action }]);
      expect(information).toHaveBeenCalledWith('first');
      expect(information).toHaveBeenCalledWith('second', 'Open');
      expect(action).not.toHaveBeenCalled();
    })
  );

  effectTest.effect.each(['success', 'error'] as const)(
    'runs a selected %s action after the showing call returned',
    (kind, { expect }) =>
      Effect.gen(function* () {
        const selection = Promise.withResolvers<string | undefined>();
        const ran = Promise.withResolvers<void>();
        const action = vi.fn(() => ran.resolve());
        (kind === 'success' ? information : errorToast).mockReturnValueOnce(selection.promise);
        setConfig({ global: kind === 'success' ? 'progressToastSuccessToast' : 'progressToastSuccessOff' });
        const service = yield* NotificationModeService;
        yield* kind === 'success'
          ? service.showSuccessNotification('Command', 'message', false, [{ label: 'Open', run: action }])
          : service.showErrorWithActions('message', [{ label: 'Open', run: action }]);
        expect(action).not.toHaveBeenCalled();
        selection.resolve('Open');
        yield* Effect.promise(() => ran.promise);
        expect(action).toHaveBeenCalledTimes(1);
        expect(item.show).not.toHaveBeenCalled();
      })
  );

  effectTest.effect('reports action rejection without turning it into an unhandled Promise', ({ expect }) =>
    Effect.gen(function* () {
      const reported = Promise.withResolvers<string>();
      information.mockResolvedValueOnce('Open');
      errorToast.mockImplementationOnce((message: string) => {
        reported.resolve(message);
        return Promise.resolve(undefined);
      });
      const service = yield* NotificationModeService;
      yield* service.showSuccessNotification('Command', 'done', false, [
        { label: 'Open', run: () => Promise.reject(new Error('Action failed')) }
      ]);
      expect(yield* Effect.promise(() => reported.promise)).toBe('Error: Action failed');
    })
  );

  effectTest.effect('resets the five-second timer and uses the latest status message when clicked', ({ expect }) =>
    Effect.gen(function* () {
      setConfig({ global: 'progressStatusBarSuccessStatusBar' });
      const service = yield* NotificationModeService;
      yield* service.showSuccessNotification('Command', 'first');
      yield* TestClock.adjust(Duration.seconds(3));
      yield* service.showSuccessNotification('Command', 'second');
      yield* TestClock.adjust(Duration.seconds(2));
      expect(item.hide).not.toHaveBeenCalled();
      expect(item.text).toBe('$(check) second');
      yield* Effect.promise(async () => await callbacks.get('fixture.status.showToast')?.());
      expect(information).toHaveBeenCalledWith('second');
      yield* TestClock.adjust(Duration.seconds(3));
      expect(item.hide).toHaveBeenCalledTimes(1);
      expect(item.name).toBe('Fixture status');
      expect(item.command).toBe('fixture.status.showToast');
    })
  );

  effectTest.effect('serializes concurrent status updates so only the latest timer hides the item', ({ expect }) =>
    Effect.gen(function* () {
      setConfig({ global: 'progressStatusBarSuccessStatusBar' });
      const service = yield* NotificationModeService;
      yield* Effect.all(
        [service.showSuccessNotification('Command', 'first'), service.showSuccessNotification('Command', 'second')],
        { concurrency: 2 }
      );
      yield* TestClock.adjust(Duration.seconds(5));
      expect(item.hide).toHaveBeenCalledTimes(1);
      expect(item.text).toBe('$(check) second');
    })
  );

  effectTest.effect(
    'keeps a displayed toast action owned when its caller is interrupted during display',
    ({ expect }) =>
      Effect.gen(function* () {
        const selection = Promise.withResolvers<string | undefined>();
        const ran = Promise.withResolvers<void>();
        const service = yield* NotificationModeService;
        const showing = yield* Effect.withFiber(fiber => {
          information.mockImplementationOnce(() => {
            fiber.interruptUnsafe();
            return selection.promise;
          });
          return service.showSuccessNotification('Command', 'done', false, [
            { label: 'Open', run: () => ran.resolve() }
          ]);
        }).pipe(Effect.andThen(Effect.yieldNow), Effect.forkScoped);
        expect(Exit.isFailure(yield* Fiber.await(showing))).toBe(true);
        selection.resolve('Open');
        yield* Effect.promise(() => ran.promise);
      })
  );

  effectTest.effect(
    'installs the replacement timer even if its caller is interrupted during status display',
    ({ expect }) =>
      Effect.gen(function* () {
        setConfig({ global: 'progressStatusBarSuccessStatusBar' });
        const service = yield* NotificationModeService;
        const showing = yield* Effect.withFiber(fiber => {
          item.show.mockImplementationOnce(() => fiber.interruptUnsafe());
          return service.showSuccessNotification('Command', 'done');
        }).pipe(Effect.andThen(Effect.yieldNow), Effect.forkScoped);
        expect(Exit.isFailure(yield* Fiber.await(showing))).toBe(true);
        yield* TestClock.adjust(Duration.seconds(5));
        expect(item.hide).toHaveBeenCalledTimes(1);
      })
  );
});

it.effect('does not run actions for dismissed or late selections after scope closure', ({ expect }) =>
  Effect.gen(function* () {
    const dismissed = Promise.withResolvers<string | undefined>();
    const late = Promise.withResolvers<string | undefined>();
    const action = vi.fn();
    information.mockReturnValueOnce(dismissed.promise).mockReturnValueOnce(late.promise);
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(notificationLayer, scope), NotificationModeService);
    yield* service.showSuccessNotification('Command', 'dismiss', false, [{ label: 'Open', run: action }]);
    dismissed.resolve(undefined);
    yield* Effect.promise(() => dismissed.promise);
    yield* service.showSuccessNotification('Command', 'late', false, [{ label: 'Open', run: action }]);
    yield* Scope.close(scope, Exit.void);
    late.resolve('Open');
    yield* Effect.promise(() => late.promise);
    expect(action).not.toHaveBeenCalled();
    expect(item.dispose).toHaveBeenCalledTimes(1);
    expect(disposedCommands).toEqual(['fixture.status.showToast']);
  })
);

it.effect('keeps actions that await their owning scope closure from deadlocking', ({ expect }) =>
  Effect.gen(function* () {
    const finished = Promise.withResolvers<void>();
    information.mockResolvedValueOnce('Close');
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(notificationLayer, scope), NotificationModeService);
    yield* service.showSuccessNotification('Command', 'done', false, [
      {
        label: 'Close',
        run: async () => {
          await Promise.resolve();
          await Effect.runPromise(Scope.close(scope, Exit.void));
          finished.resolve();
        }
      }
    ]);
    yield* Effect.promise(() => finished.promise);
    expect(item.dispose).toHaveBeenCalledTimes(1);
    expect(callbacks.has('fixture.status.showToast')).toBe(false);
  })
);

it.effect('does not join an arbitrary started native action Promise during disposal', ({ expect }) =>
  Effect.gen(function* () {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    information.mockResolvedValueOnce('Open');
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(notificationLayer, scope), NotificationModeService);
    yield* Effect.gen(function* () {
      yield* service.showSuccessNotification('Command', 'done', false, [
        {
          label: 'Open',
          run: () => {
            started.resolve();
            return release.promise;
          }
        }
      ]);
      yield* Effect.promise(() => started.promise);
      yield* Scope.close(scope, Exit.void);
      expect(item.dispose).toHaveBeenCalledTimes(1);
    }).pipe(Effect.ensuring(Effect.sync(release.resolve)));
  })
);

it.effect('joins background cleanup before releasing native resources in the service scope', ({ expect }) =>
  Effect.gen(function* () {
    setConfig({ global: 'progressStatusBarSuccessStatusBar' });
    const started = yield* Deferred.make<void>();
    const finalizing = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const clock = clockWithSleep(() =>
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onExit(() => Deferred.succeed(finalizing, undefined).pipe(Effect.andThen(Deferred.await(release))))
      )
    );
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(notificationLayer, scope), NotificationModeService);
    yield* service.showSuccessNotification('Command', 'done').pipe(Effect.provideService(Clock.Clock, clock));
    yield* Deferred.await(started);
    const closingScope = yield* Effect.gen(function* () {
      const closing = yield* Scope.close(scope, Exit.void).pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(finalizing);
      expect(item.dispose).not.toHaveBeenCalled();
      expect(disposedCommands).toEqual([]);
      return closing;
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    yield* Fiber.join(closingScope);
    expect(item.dispose).toHaveBeenCalledTimes(1);
    expect(disposedCommands).toEqual(['fixture.status.showToast']);
  })
);

it.effect('retains native cleanup defects while releasing the other resource', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('Command cleanup failed');
    vi.mocked(vscode.commands.registerCommand).mockImplementationOnce(() => ({
      dispose: () => {
        throw defect;
      }
    }));
    const scope = yield* Scope.fork(yield* Effect.scope);
    yield* Layer.buildWithScope(notificationLayer, scope);
    const exit = yield* Scope.close(scope, Exit.void).pipe(Effect.exit);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit))
      expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)).toBe(true);
    expect(item.dispose).toHaveBeenCalledTimes(1);
  })
);

it.effect('keeps local notification shutdown separate from a caller channel using the same memo map', ({ expect }) =>
  Effect.gen(function* () {
    const memoMap = yield* Layer.makeMemoMap;
    const channel = Context.get(
      yield* Layer.buildWithMemoMap(makeChannelServiceLayer('Caller'), memoMap, yield* Effect.scope),
      ChannelService
    );
    const notificationScope = yield* Scope.fork(yield* Effect.scope);
    yield* Layer.buildWithMemoMap(notificationLayer, memoMap, notificationScope);
    yield* Scope.close(notificationScope, Exit.void);
    yield* channel.appendToChannel('still active');
    const output = yield* channel.getChannel;
    expect(output.appendLine).toHaveBeenCalledWith('still active');
    expect(output.dispose).not.toHaveBeenCalled();
  })
);

it.effect('releases a created status item when later command registration fails', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('Command registration failed');
    vi.mocked(vscode.commands.registerCommand).mockImplementationOnce(() => {
      throw defect;
    });
    const exit = yield* Layer.build(notificationLayer).pipe(Effect.exit);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit))
      expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)).toBe(true);
    expect(item.dispose).toHaveBeenCalledTimes(1);
  })
);

it.effect('runs background cleanup without replaying its exit as a native disposal failure', ({ expect }) =>
  Effect.gen(function* () {
    setConfig({ global: 'progressStatusBarSuccessStatusBar' });
    const started = yield* Deferred.make<void>();
    const backgroundDefect = new Error('Timer cleanup failed');
    const nativeDefect = new Error('Status item cleanup failed');
    const finalized = vi.fn();
    const clock = clockWithSleep(() =>
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.ensuring(Effect.sync(finalized).pipe(Effect.andThen(Effect.die(backgroundDefect))))
      )
    );
    item.dispose.mockImplementationOnce(() => {
      throw nativeDefect;
    });
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(notificationLayer, scope), NotificationModeService);
    yield* service.showSuccessNotification('Command', 'done').pipe(Effect.provideService(Clock.Clock, clock));
    yield* Deferred.await(started);
    const exit = yield* Scope.close(scope, Exit.void).pipe(Effect.exit);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === backgroundDefect)).toBe(
        false
      );
      expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === nativeDefect)).toBe(true);
    }
    expect(item.dispose).toHaveBeenCalledTimes(1);
    expect(finalized).toHaveBeenCalledTimes(1);
    expect(disposedCommands).toEqual(['fixture.status.showToast']);
  })
);
