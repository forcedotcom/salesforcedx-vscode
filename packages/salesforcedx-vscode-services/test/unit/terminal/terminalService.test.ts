/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import {
  ConfigService,
  FailedToCreateConfigAggregatorError,
  type SimpleExecInput,
  TerminalService,
  TerminalServiceError
} from '@salesforce/vscode-services/v2';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as PlatformError from 'effect/PlatformError';
import type * as ChildProcess from 'effect/process/ChildProcess';
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner';
import * as Scope from 'effect/Scope';
import * as Sink from 'effect/Sink';
import * as Stream from 'effect/Stream';
import * as TestClock from 'effect/testing/TestClock';
import * as Tracer from 'effect/Tracer';
import * as vscode from 'vscode';
import { SettingsServiceLayer } from '../../../src/vscode/settingsService.js';
import { TerminalServiceLayer, TerminalServiceWebLayer } from '../../../src/terminal/terminalService.js';

const settings = new Map<string, unknown>();
let settingsFail = false;
const cliTelemetry = vi.fn<ConfigService['Service']['isCliTelemetryDisabled']>(() => Effect.succeed(false));
beforeEach(() => {
  settings.clear();
  settingsFail = false;
  cliTelemetry.mockReturnValue(Effect.succeed(false));
  vi.stubEnv('NODE_EXTRA_CA_CERTS', undefined);
  vi.spyOn(vscode.workspace, 'getConfiguration').mockImplementation(section => {
    if (settingsFail) throw new Error('settings unavailable');
    return { get: (key: string) => settings.get(`${section}.${key}`) } as vscode.WorkspaceConfiguration;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const encoder = new TextEncoder();
const bytes = (value = '') => Stream.succeed(encoder.encode(value));
const fixture = Effect.fnUntraced(function* (
  options: {
    readonly stdout?: Stream.Stream<Uint8Array, PlatformError.PlatformError>;
    readonly stderr?: Stream.Stream<Uint8Array, PlatformError.PlatformError>;
    readonly exit?: Effect.Effect<ChildProcessSpawner.ExitCode, PlatformError.PlatformError>;
    readonly spawnError?: PlatformError.PlatformError;
    readonly cleanup?: Effect.Effect<void>;
  } = {}
) {
  const acquired = Promise.withResolvers<void>();
  const closed = vi.fn();
  const commands: ChildProcess.Command[] = [];
  const stdout = options.stdout ?? bytes();
  const stderr = options.stderr ?? bytes();
  const exitCode = options.exit ?? Effect.succeed(ChildProcessSpawner.ExitCode(0));
  const spawn: ChildProcessSpawner.ChildProcessSpawner['Service']['spawn'] = command => {
    commands.push(command);
    return options.spawnError
      ? Effect.fail(options.spawnError)
      : Effect.acquireRelease(
          Effect.sync(() => {
            acquired.resolve();
            return ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(1),
              exitCode,
              exitStatus: exitCode.pipe(Effect.map(code => ({ _tag: 'Exited' as const, code }))),
              isRunning: Effect.succeed(true),
              kill: () => Effect.void,
              stdin: Sink.drain,
              stdout,
              stderr,
              all: Stream.merge(stdout, stderr),
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
              unref: Effect.succeed(Effect.void)
            });
          }),
          () => (options.cleanup ?? Effect.void).pipe(Effect.andThen(Effect.sync(closed)))
        );
  };
  const layer = TerminalServiceLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        SettingsServiceLayer,
        Layer.mock(ConfigService, { isCliTelemetryDisabled: cliTelemetry }),
        Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, ChildProcessSpawner.make(spawn))
      )
    )
  );
  const service = Context.get(yield* Layer.build(layer), TerminalService);
  // Read the environment after this test has installed its stubs.
  const configProvider = ConfigProvider.fromEnv();
  const simpleExec = <A>(input: SimpleExecInput<A>) =>
    service.simpleExec(input).pipe(Effect.provideService(ConfigProvider.ConfigProvider, configProvider));
  return { simpleExec, acquired: acquired.promise, closed, commands };
});
const simple = { executable: 'sf', args: ['org', 'display'], parse: (stdout: string) => stdout } as const;

it.effect('preserves argv/cwd, trims only before parsing, and keeps argument/env secrets off spans', ({ expect }) =>
  Effect.gen(function* () {
    const { simpleExec, commands, closed } = yield* fixture({
      stdout: bytes('  hello 👋\n'),
      stderr: bytes('warning')
    });
    const spans: Tracer.Span[] = [];
    const tracer = Tracer.make({
      span: options => {
        const span = Tracer.nativeTracer.span(options);
        spans.push(span);
        return span;
      }
    });
    const parse = vi.fn((value: string) => ({ value }));
    expect(
      yield* simpleExec({
        ...simple,
        args: ['--target-org', 'secret-user', '; echo unsafe'],
        cwd: '/project with spaces',
        env: { SECRET: 'secret-token' },
        parse
      }).pipe(Effect.withTracer(tracer))
    ).toEqual({ value: 'hello 👋' });
    expect(parse).toHaveBeenCalledExactlyOnceWith('hello 👋');
    expect(commands[0]).toMatchObject({
      _tag: 'StandardCommand',
      command: 'sf',
      args: ['--target-org', 'secret-user', '; echo unsafe'],
      options: { cwd: '/project with spaces', shell: false }
    });
    expect(closed).toHaveBeenCalledTimes(1);
    const attributes = spans.find(span => span.name === 'TerminalService.simpleExec')?.attributes;
    expect(attributes?.get('terminal.timeout.ms')).toBe(30_000);
    expect(attributes?.get('terminal.cwd.set')).toBe(true);
    expect(attributes?.get('terminal.stdout.bytes')).toBe(13);
    expect(attributes?.get('terminal.stderr.bytes')).toBe(7);
    expect(attributes?.get('envKeys')).toContain('SECRET');
    expect(JSON.stringify(spans.map(span => Object.fromEntries(span.attributes)))).not.toMatch(
      /secret-user|secret-token|echo unsafe|project with spaces/
    );
  })
);

it.effect.each([
  [{}, { SF_LOG_LEVEL: 'fatal' }],
  [{ 'salesforcedx-vscode-core.SF_LOG_LEVEL': 'debug' }, { SF_LOG_LEVEL: 'debug' }],
  [{ 'salesforcedx-vscode-core.NODE_EXTRA_CA_CERTS': '/setting.pem' }, { NODE_EXTRA_CA_CERTS: '/setting.pem' }],
  [{ 'telemetry.telemetryLevel': 'off' }, { SF_DISABLE_TELEMETRY: 'true' }],
  [{ 'salesforcedx-vscode-core.telemetry.enabled': false }, { SF_DISABLE_TELEMETRY: 'true' }]
] as const)('preserves sf setting defaults and precedence %#', ([values, expected], { expect }) =>
  Effect.gen(function* () {
    Object.entries(values).forEach(([key, value]) => settings.set(key, value));
    const { simpleExec, commands } = yield* fixture();
    yield* simpleExec(simple);
    expect(commands[0]).toMatchObject({
      options: {
        env: { SF_JSON_TO_STDOUT: 'true', FORCE_COLOR: '0', SFDX_TOOL: 'salesforce-vscode-extensions', ...expected }
      }
    });
    if ('SF_DISABLE_TELEMETRY' in expected) expect(cliTelemetry).not.toHaveBeenCalled();
  })
);

it.effect.each([undefined, '', '/ambient.pem'])(
  'omits empty CA certs, otherwise uses ambient fallback: %s',
  (ca, { expect }) =>
    Effect.gen(function* () {
      vi.stubEnv('NODE_EXTRA_CA_CERTS', ca);
      const { simpleExec, commands } = yield* fixture();
      yield* simpleExec(simple);
      if (ca) expect(commands[0]).toMatchObject({ options: { env: { NODE_EXTRA_CA_CERTS: ca } } });
      else if (commands[0]?._tag === 'StandardCommand')
        expect(commands[0].options.env).not.toHaveProperty('NODE_EXTRA_CA_CERTS');
    })
);

it.effect('prefers configured certs and caller env over ambient values and every sf default', ({ expect }) =>
  Effect.gen(function* () {
    vi.stubEnv('NODE_EXTRA_CA_CERTS', '/ambient.pem');
    settings.set('salesforcedx-vscode-core.NODE_EXTRA_CA_CERTS', '/setting.pem');
    cliTelemetry.mockReturnValue(Effect.succeed(true));
    const { simpleExec, commands } = yield* fixture();
    yield* simpleExec({
      ...simple,
      env: { FORCE_COLOR: '1', SF_LOG_LEVEL: 'trace', SF_DISABLE_TELEMETRY: 'false' }
    });
    expect(commands[0]).toMatchObject({
      options: {
        env: {
          SF_JSON_TO_STDOUT: 'true',
          SFDX_TOOL: 'salesforce-vscode-extensions',
          FORCE_COLOR: '1',
          SF_LOG_LEVEL: 'trace',
          SF_DISABLE_TELEMETRY: 'false',
          NODE_EXTRA_CA_CERTS: '/setting.pem'
        }
      }
    });
  })
);

it.effect('omits telemetry disablement when every switch allows it', ({ expect }) =>
  Effect.gen(function* () {
    const { simpleExec, commands } = yield* fixture();
    yield* simpleExec(simple);
    if (commands[0]?._tag === 'StandardCommand')
      expect(commands[0].options.env).not.toHaveProperty('SF_DISABLE_TELEMETRY');
  })
);

it.effect.each(['settings', 'config'] as const)('still executes after a %s lookup failure', (failing, { expect }) =>
  Effect.gen(function* () {
    settingsFail = failing === 'settings';
    if (failing === 'config')
      cliTelemetry.mockReturnValue(Effect.fail(new FailedToCreateConfigAggregatorError({ message: 'no workspace' })));
    const { simpleExec, commands } = yield* fixture();
    expect(yield* simpleExec(simple)).toBe('');
    expect(commands[0]).toMatchObject({
      options: { env: { SF_JSON_TO_STDOUT: 'true', FORCE_COLOR: '0', SFDX_TOOL: 'salesforce-vscode-extensions' } }
    });
    if (commands[0]?._tag === 'StandardCommand')
      expect(commands[0].options.env).not.toHaveProperty('SF_DISABLE_TELEMETRY');
  })
);

it.effect.each([undefined, { EXTRA: 'value' }])(
  'passes non-sf commands without reading settings/config or injecting env',
  (env, { expect }) =>
    Effect.gen(function* () {
      settingsFail = true;
      const { simpleExec, commands } = yield* fixture();
      yield* simpleExec({ ...simple, executable: 'echo', args: ['sf'], env });
      expect(commands[0]).toMatchObject({ command: 'echo', args: ['sf'], options: { env, cwd: undefined } });
      expect(cliTelemetry).not.toHaveBeenCalled();
    })
);

it.effect('decodes UTF-8 split across chunks and drains stdout/stderr concurrently with exit', ({ expect }) =>
  Effect.gen(function* () {
    const done = Promise.withResolvers<void>();
    const utf8 = encoder.encode('€👍');
    const { simpleExec } = yield* fixture({
      stdout: Stream.fromIterable([utf8.slice(0, 1), utf8.slice(1, 4), utf8.slice(4)]),
      stderr: Stream.fromEffect(
        Effect.sync(() => {
          done.resolve();
          return encoder.encode('stderr');
        })
      ),
      exit: Effect.promise(() => done.promise).pipe(Effect.as(ChildProcessSpawner.ExitCode(0)))
    });
    expect(yield* simpleExec(simple)).toBe('€👍');
  })
);

it.effect('drains retrieve-scale output beyond exec maxBuffer', ({ expect }) =>
  Effect.gen(function* () {
    const output = 'x'.repeat(2 * 1024 * 1024);
    const { simpleExec } = yield* fixture({ stdout: bytes(output) });
    expect(yield* simpleExec({ ...simple, parse: value => value.length })).toBe(output.length);
  })
);

it.effect.each(['stdout', 'stderr'] as const)(
  'enforces the existing 100MB %s cap and closes the process',
  (stream, { expect }) =>
    Effect.gen(function* () {
      const chunk = new Uint8Array(1024 * 1024);
      const { simpleExec, closed } = yield* fixture({
        [stream]: Stream.fromIterable(Array.from({ length: 101 }, () => chunk))
      });
      const failure = yield* simpleExec(simple).pipe(Effect.flip);
      expect(failure).toMatchObject({
        _tag: 'TerminalServiceError',
        errorType: 'unknown',
        message: 'Command failed (ERR_CHILD_PROCESS_STDIO_MAXBUFFER)',
        stdoutBytes: 101 * chunk.length
      });
      expect(closed).toHaveBeenCalledTimes(1);
    })
);

it.effect('keeps nonzero stdout JSON, stderr, exit code and byte counts without invocation details', ({ expect }) =>
  Effect.gen(function* () {
    const output = '{"message":"port 1717 already in use"}';
    const { simpleExec, closed } = yield* fixture({
      stdout: bytes(output),
      stderr: bytes(' warning\n'),
      exit: Effect.succeed(ChildProcessSpawner.ExitCode(1))
    });
    const parse = vi.fn<typeof simple.parse>();
    const failure = yield* simpleExec({ ...simple, args: ['secret-user'], parse }).pipe(Effect.flip);
    expect(failure).toBeInstanceOf(TerminalServiceError);
    expect(failure).toMatchObject({
      errorType: 'nonzero_exit',
      exitCode: 1,
      message: `Command failed (1)\nwarning\n${output}`,
      stdoutBytes: encoder.encode(output).length,
      stderrBytes: 9
    });
    expect(failure.message).not.toContain('secret-user');
    expect(parse).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
  })
);

it.effect.each(['spawn', 'stdout', 'stderr', 'exit'] as const)(
  'maps a %s PlatformError without leaking executable or args',
  (stage, { expect }) =>
    Effect.gen(function* () {
      const error = PlatformError.systemError({
        _tag: 'NotFound',
        module: 'ChildProcess',
        method: 'spawn',
        pathOrDescriptor: 'secret-executable',
        description: 'secret-user'
      });
      const { simpleExec, closed } = yield* fixture({
        ...(stage === 'spawn' ? { spawnError: error } : {}),
        ...(stage === 'exit' ? { exit: Effect.fail(error) } : {}),
        ...(stage === 'stdout' || stage === 'stderr' ? { [stage]: Stream.fail(error) } : {})
      });
      const failure = yield* simpleExec(simple).pipe(Effect.flip);
      expect(failure).toMatchObject({ errorType: 'spawn_error', message: 'Command failed (NotFound)' });
      expect(JSON.stringify(failure)).not.toMatch(/secret-executable|secret-user/);
      expect(closed).toHaveBeenCalledTimes(stage === 'spawn' ? 0 : 1);
    })
);

it.effect('keeps parse callback exceptions as defects and closes before parsing', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('parse defect');
    const { simpleExec, closed } = yield* fixture({ stdout: bytes('data') });
    const exit = yield* simpleExec({
      ...simple,
      parse: () => {
        expect(closed).toHaveBeenCalledTimes(1);
        throw defect;
      }
    }).pipe(Effect.exit);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit))
      expect(exit.cause.reasons).toContainEqual(expect.objectContaining({ _tag: 'Die', defect }));
  })
);

it.effect.each(['cancel', 'dispose', 'timeout'] as const)(
  'waits for slow process cleanup after %s and never parses',
  (mode, { expect }) =>
    Effect.gen(function* () {
      const finalizing = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const scope = yield* Scope.fork(yield* Effect.scope);
      const { simpleExec, acquired, closed } = yield* fixture({
        stdout: Stream.never,
        stderr: Stream.never,
        exit: Effect.never,
        cleanup: Effect.promise(() => {
          finalizing.resolve();
          return release.promise;
        })
      }).pipe(Scope.provide(scope));
      const parse = vi.fn();
      let returned = false;
      const operation = simpleExec({ ...simple, parse, timeout: Duration.seconds(1) }).pipe(
        Effect.onExit(() =>
          Effect.sync(() => {
            returned = true;
          })
        )
      );
      // The external caller's invocation belongs to a different scope from the provider.
      const running = yield* mode === 'dispose'
        ? operation.pipe(TestClock.withLive, Effect.forkScoped)
        : operation.pipe(Effect.forkIn(scope));
      const stopping = yield* Effect.gen(function* () {
        yield* Effect.promise(() => acquired);
        if (mode === 'dispose') {
          yield* Scope.close(scope, Exit.void);
          expect(returned).toBe(false);
          expect(closed).not.toHaveBeenCalled();
        }
        const stop = yield* (
          mode === 'timeout' ? TestClock.adjust(Duration.seconds(1)) : Fiber.interrupt(running)
        ).pipe(Effect.forkScoped);
        yield* Effect.promise(() => finalizing.promise);
        expect(returned).toBe(false);
        expect(closed).not.toHaveBeenCalled();
        expect(parse).not.toHaveBeenCalled();
        return stop;
      }).pipe(Effect.ensuring(Effect.sync(() => release.resolve())));
      yield* Fiber.join(stopping);
      const exit = yield* Fiber.await(running);
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit))
        expect(
          exit.cause.reasons.some(reason =>
            mode === 'timeout'
              ? reason._tag === 'Fail' && reason.error.errorType === 'timeout'
              : reason._tag === 'Interrupt'
          )
        ).toBe(true);
      expect(closed).toHaveBeenCalledTimes(1);
    })
);

it.effect('preserves a process cleanup defect during caller interruption', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('process cleanup defect');
    const { simpleExec, acquired } = yield* fixture({
      stdout: Stream.never,
      stderr: Stream.never,
      exit: Effect.never,
      cleanup: Effect.die(defect)
    });
    const running = yield* simpleExec(simple).pipe(Effect.forkScoped);
    yield* Effect.promise(() => acquired);
    yield* Fiber.interrupt(running);
    const exit = yield* Fiber.await(running);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      expect(exit.cause.reasons.some(reason => reason._tag === 'Interrupt')).toBe(true);
      expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)).toBe(true);
    }
  })
);

it.effect('propagates native process cleanup defects after timeout without parsing', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('process cleanup defect');
    const finalized = vi.fn();
    const parse = vi.fn();
    const { simpleExec, acquired } = yield* fixture({
      stdout: Stream.never,
      stderr: Stream.never,
      exit: Effect.never,
      cleanup: Effect.sync(finalized).pipe(Effect.andThen(Effect.die(defect)))
    });
    const running = yield* simpleExec({ ...simple, parse, timeout: Duration.seconds(1) }).pipe(Effect.forkScoped);
    yield* Effect.promise(() => acquired);
    yield* TestClock.adjust(Duration.seconds(1));
    const exit = yield* Fiber.await(running);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit))
      expect(exit.cause.reasons.some(reason => reason._tag === 'Die' && reason.defect === defect)).toBe(true);
    expect(finalized).toHaveBeenCalledTimes(1);
    expect(parse).not.toHaveBeenCalled();
  })
);

it.effect('fails on web without requesting settings, config or a process spawner', ({ expect }) =>
  Effect.gen(function* () {
    const service = Context.get(yield* Layer.build(TerminalServiceWebLayer), TerminalService);
    expect(yield* service.simpleExec(simple).pipe(Effect.flip)).toMatchObject({
      errorType: 'unsupported_platform',
      message: 'Not available on web'
    });
    expect(cliTelemetry).not.toHaveBeenCalled();
  })
);
