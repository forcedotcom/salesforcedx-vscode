/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodePath from '@effect/platform-node/NodePath';
import { _electron as electron, type ElectronApplication } from '@playwright/test';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import * as Path from 'effect/Path';
import * as PlatformError from 'effect/PlatformError';
import { EventEmitter } from 'node:events';
import { SessionService, SessionServiceLayer } from '../src/sessionService';

vi.mock('@playwright/test', () => ({ _electron: { launch: vi.fn() } }));
vi.mock('@salesforce/playwright-vscode-ext', () => ({ redactValue: (value: unknown) => value }));

const PlatformLayer = Layer.merge(NodeFileSystem.layer, NodePath.layer);
const TestLayer = Layer.merge(SessionServiceLayer.pipe(Layer.provide(PlatformLayer)), PlatformLayer);

const launchSession = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const artifactRoot = yield* fs.makeTempDirectoryScoped({ prefix: 'drivable-vscode-session-test-' });
  const consoleEvents = new EventEmitter();
  const page = {
    waitForLoadState: async () => {},
    setViewportSize: async () => {},
    waitForSelector: async () => {},
    screenshot: vi.fn(async () => Buffer.from('screenshot')),
    video: () => undefined,
    on: consoleEvents.on.bind(consoleEvents),
    off: consoleEvents.off.bind(consoleEvents)
  };
  const app = {
    firstWindow: async () => page,
    process: () => ({ exitCode: 0 }),
    close: vi.fn(async () => {})
  };
  const launch = vi.spyOn(electron, 'launch');
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- fake implements only the Electron boundary used by session launch and shutdown
  launch.mockResolvedValue(app as unknown as ElectronApplication);
  const sessionService = yield* SessionService;
  const session = yield* sessionService.launch({
    repoRoot: path.resolve(__dirname, '../../..'),
    artifactRoot,
    extensionMode: 'dev',
    vscodeExecutable: 'test-vscode',
    objective: 'Verify session shutdown'
  });
  yield* Effect.addFinalizer(() => session.close.pipe(Effect.orDie));
  const userDataDir = yield* Effect.fromNullishOr(
    launch.mock.calls[0][0]?.args?.find(arg => arg.startsWith('--user-data-dir='))
  ).pipe(Effect.map(arg => arg.slice('--user-data-dir='.length)));
  return { fs, path, session, userDataDir, consoleEvents, app, page };
});

describe('SessionService shutdown', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('drains console writes, removes resources, saves final artifacts and closes only once', async () => {
    await Effect.gen(function* () {
      const { fs, path, session, userDataDir, consoleEvents, app, page } = yield* launchSession;
      expect(yield* fs.exists(session.workspaceDir)).toBe(true);
      expect(yield* fs.exists(userDataDir)).toBe(true);
      expect(consoleEvents.listenerCount('console')).toBe(1);
      consoleEvents.emit('console', {
        type: () => 'log',
        text: () => 'last renderer entry',
        location: () => ({ url: 'file:///extension.js', lineNumber: 1, columnNumber: 2 })
      });

      yield* session.close;

      expect(consoleEvents.listenerCount('console')).toBe(0);
      expect(yield* fs.exists(session.workspaceDir)).toBe(false);
      expect(yield* fs.exists(userDataDir)).toBe(false);
      expect(
        JSON.parse(yield* fs.readFileString(path.join(session.artifactDir, 'renderer-console.jsonl')))
      ).toMatchObject({
        text: 'last renderer entry'
      });
      expect(JSON.parse(yield* fs.readFileString(path.join(session.artifactDir, 'summary.json')))).toMatchObject({
        runId: session.runId,
        status: 'completed-with-limitations'
      });
      expect(JSON.parse(yield* fs.readFileString(path.join(session.artifactDir, 'actions.jsonl')))).toMatchObject({
        kind: 'session-closing'
      });
      expect(page.screenshot).toHaveBeenCalledWith({
        path: path.join(session.artifactDir, 'screenshots', 'final.png')
      });

      yield* session.close;

      expect(app.close).toHaveBeenCalledTimes(1);
      expect(page.screenshot).toHaveBeenCalledTimes(1);
      expect(yield* session.observe.pipe(Effect.flip)).toMatchObject({
        _tag: 'DrivableVscodeStateError',
        state: 'closed'
      });
    }).pipe(Effect.scoped, Effect.provide(TestLayer), Effect.runPromise);
  });

  test('reports failed directory cleanup while still closing Electron, removing the workspace and writing artifacts', async () => {
    await Effect.gen(function* () {
      const { fs, path, session, userDataDir, consoleEvents, app } = yield* launchSession;
      const removeDirectory = fs.remove;
      const remove = vi.spyOn(fs, 'remove').mockImplementation((directory, options) =>
        directory === userDataDir
          ? Effect.fail(
              PlatformError.systemError({
                module: 'FileSystem',
                method: 'remove',
                _tag: 'PermissionDenied',
                pathOrDescriptor: directory,
                description: 'user data cleanup denied'
              })
            )
          : removeDirectory(directory, options)
      );

      const error = yield* session.close.pipe(Effect.flip, Effect.ensuring(Effect.sync(() => remove.mockRestore())));

      expect(error).toMatchObject({
        _tag: 'DrivableVscodeTeardownError',
        message: 'Drivable VS Code session teardown failed',
        cause: expect.stringContaining('Failed to remove VS Code user data')
      });
      expect(error.cause).toContain('user data cleanup denied');
      expect(app.close).toHaveBeenCalledTimes(1);
      expect(consoleEvents.listenerCount('console')).toBe(0);
      expect(yield* fs.exists(session.workspaceDir)).toBe(false);
      expect(yield* fs.exists(userDataDir)).toBe(true);
      expect(JSON.parse(yield* fs.readFileString(path.join(session.artifactDir, 'summary.json')))).toMatchObject({
        status: 'failed',
        limitations: expect.arrayContaining([expect.stringContaining('Failed to remove VS Code user data')])
      });
    }).pipe(Effect.scoped, Effect.provide(TestLayer), Effect.runPromise);
  });
});
