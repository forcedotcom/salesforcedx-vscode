/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { ConfigService, TerminalService } from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as ChildProcess from 'effect/process/ChildProcess';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import * as Stream from 'effect/Stream';
import * as TestClock from 'effect/testing/TestClock';
import { CrossSpawnChildProcessSpawnerLayer } from '../../../src/terminal/crossSpawnChildProcessSpawner.js';
import { SettingsServiceLayer } from '../../../src/vscode/settingsService.js';
import { TerminalServiceLayer } from '../../../src/terminal/terminalService.js';

const terminal = TerminalServiceLayer.pipe(
  Layer.provide(Layer.mergeAll(CrossSpawnChildProcessSpawnerLayer, SettingsServiceLayer, Layer.mock(ConfigService, {})))
);
const execute = (script: string, args: readonly string[] = []) =>
  TerminalService.use(service =>
    service.simpleExec({
      executable: process.execPath,
      args: ['-e', script, '--', ...args],
      parse: value => value
    })
  );

it.layer(terminal, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect(
    'executes a real argv vector with spaces/metacharacters intact, inherited env and cwd',
    ({ expect }) =>
      Effect.gen(function* () {
        const args = ['space value', '; echo injected', '"quoted"', '$HOME'];
        const result = yield* TerminalService.use(service =>
          service.simpleExec({
            executable: process.execPath,
            args: [
              '-e',
              'process.stdout.write(JSON.stringify({args:process.argv.slice(1),cwd:process.cwd(),overlay:process.env.TERMINAL_NATIVE_TEST,path:process.env.PATH}))',
              '--',
              ...args
            ],
            env: { TERMINAL_NATIVE_TEST: 'overlay' },
            cwd: process.cwd(),
            parse: value => JSON.parse(value) as unknown
          })
        );
        expect(result).toEqual({ args, cwd: process.cwd(), overlay: 'overlay', path: process.env.PATH });
      })
  );

  effectTest.effect('drains a real process stdout and stderr concurrently beyond exec maxBuffer', ({ expect }) =>
    Effect.gen(function* () {
      const result = yield* execute(
        'process.stdout.write("x".repeat(2*1024*1024));process.stderr.write("y".repeat(2*1024*1024))'
      );
      expect(result).toHaveLength(2 * 1024 * 1024);
    })
  );

  effectTest.effect('keeps real nonzero-exit stdout JSON and stderr', ({ expect }) =>
    Effect.gen(function* () {
      expect(
        yield* execute('console.log("{\\"error\\":\\"failed\\"}");console.error("warning");process.exitCode=7').pipe(
          Effect.flip
        )
      ).toMatchObject({
        errorType: 'nonzero_exit',
        exitCode: 7,
        message: 'Command failed (7)\nwarning\n{"error":"failed"}'
      });
    })
  );

  effectTest.effect('reports a missing native executable using its platform process result', ({ expect }) =>
    Effect.gen(function* () {
      const missingExecutable = join(tmpdir(), 'missing-v4-fixture-executable.exe');
      const error = yield* TerminalService.use(service =>
        service.simpleExec({ executable: missingExecutable, args: [], parse: value => value })
      ).pipe(Effect.flip);
      expect(error).toMatchObject(
        process.platform === 'win32'
          ? { errorType: 'nonzero_exit', exitCode: 1 }
          : { errorType: 'spawn_error', message: 'Command failed (NotFound)' }
      );
    })
  );
});

it.effect('kills and joins a real sleeping process when interrupted while an output pull is pending', ({ expect }) =>
  Effect.gen(function* () {
    const ready = Promise.withResolvers<number>();
    const spawner = Context.get(yield* Layer.build(CrossSpawnChildProcessSpawnerLayer), ChildProcessSpawner);
    const running = yield* Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(process.execPath, ['-e', 'console.log("ready");setInterval(()=>{},1000)'])
      );
      yield* child.stdout.pipe(
        Stream.decodeText(),
        Stream.tap(() => Effect.sync(() => ready.resolve(child.pid))),
        Stream.runDrain
      );
    }).pipe(Effect.scoped, Effect.forkScoped);
    const pid = yield* Effect.promise(() => ready.promise);
    yield* Fiber.interrupt(running);
    expect(Exit.isFailure(yield* Fiber.await(running))).toBe(true);
    expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  }).pipe(TestClock.withLive)
);

it.effect('times out a real sleeping process without leaving an active child', ({ expect }) =>
  Effect.gen(function* () {
    const started = Promise.withResolvers<number>();
    const capturing = Layer.effect(
      ChildProcessSpawner,
      ChildProcessSpawner.pipe(
        Effect.map(spawner => ({
          ...spawner,
          spawn: (command: ChildProcess.Command) =>
            spawner.spawn(command).pipe(Effect.tap(child => Effect.sync(() => started.resolve(child.pid))))
        }))
      )
    ).pipe(Layer.provide(CrossSpawnChildProcessSpawnerLayer));
    const layer = TerminalServiceLayer.pipe(
      Layer.provide(Layer.mergeAll(capturing, SettingsServiceLayer, Layer.mock(ConfigService, {})))
    );
    const service = Context.get(yield* Layer.build(layer), TerminalService);
    const running = yield* service
      .simpleExec({
        executable: process.execPath,
        args: ['-e', 'setInterval(()=>{},1000)'],
        parse: value => value,
        timeout: Duration.seconds(1)
      })
      .pipe(Effect.flip, Effect.forkScoped);
    const pid = yield* Effect.promise(() => started.promise);
    yield* TestClock.adjust(Duration.seconds(1));
    expect(yield* Fiber.join(running)).toMatchObject({ errorType: 'timeout' });
    expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  })
);
