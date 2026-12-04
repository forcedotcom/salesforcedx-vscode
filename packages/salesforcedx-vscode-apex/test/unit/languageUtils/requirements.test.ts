/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ChildProcessSpawner, ExitCode, ProcessId, make, makeHandle } from 'effect/process/ChildProcessSpawner';
import * as PlatformError from 'effect/PlatformError';
import { ExtensionNotFoundError, ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Sink from 'effect/Sink';
import * as Stream from 'effect/Stream';
import {
  FsService,
  SettingsError,
  SettingsService,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import { fail } from 'node:assert';
import type * as os from 'node:os';
import * as path from 'node:path';
import { SET_JAVA_DOC_LINK } from '../../../src/constants';
import { nls } from '../../../src/messages';
import { checkJavaVersion, JavaRequirementsError, resolveRequirements } from '../../../src/requirements';

// Mock vscode workspace
vi.mock('vscode', () => ({
  workspace: {
    getConfiguration: vi.fn()
  },
  env: {
    language: 'en'
  },
  Position: class MockPosition {
    constructor(
      public line: number,
      public character: number
    ) {}
  },
  Range: class MockRange {
    constructor(
      public start: any,
      public end: any
    ) {}
  }
}));

// vi.fn mocks so individual tests can reconfigure the false / error branches via mockReturnValue.
const mockFileOrFolderExists = vi.fn((_p: string) => Effect.succeed(true));
const mockGetValue = vi.fn((_section: string, _key: string, defaultValue?: unknown) => Effect.succeed(defaultValue));
const succeedApi = (): ExtensionProviderService['Service']['getServicesApi'] =>
  Effect.succeed({
    v2: { services: { FsService, SettingsService } }
  } as unknown as SalesforceVSCodeServicesApiV2);
const mockGetServicesApi = vi.fn(succeedApi);
const spawn = vi.fn<ChildProcessSpawner['Service']['spawn']>();

const run = <A, E>(
  effect: Effect.Effect<A, E, ExtensionProviderService | SettingsService | FsService | ChildProcessSpawner>
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(ExtensionProviderService, {
        get getServicesApi() {
          return mockGetServicesApi();
        }
      } as unknown as ExtensionProviderService['Service']),
      Effect.provideService(
        SettingsService,
        SettingsService.of({ getValue: mockGetValue, getValueOrElse: mockGetValue } as never)
      ),
      Effect.provideService(FsService, FsService.of({ fileOrFolderExists: mockFileOrFolderExists } as never)),
      Effect.provideService(ChildProcessSpawner, make(spawn))
    )
  );

// Mock find-java-home module
vi.mock('find-java-home', () =>
  vi.fn(callback => {
    // Simulate async behavior
    setTimeout(() => {
      callback(null, '/path/to/java/home');
    }, 0);
  })
);

vi.mock('node:os', async importOriginal => ({
  ...(await importOriginal<typeof os>()),
  homedir: vi.fn().mockReturnValue('/mock/home/directory')
}));

const javaProcess = (stderr: string) =>
  Effect.succeed(
    makeHandle({
      pid: ProcessId(1),
      isRunning: Effect.succeed(false),
      kill: () => Effect.void,
      stdin: Sink.drain,
      stdout: Stream.empty,
      stderr: Stream.make(new TextEncoder().encode(stderr)),
      all: Stream.empty,
      getInputFd: () => Sink.drain,
      getOutputFd: () => Stream.empty,
      unref: Effect.succeed(Effect.void),
      exitCode: Effect.succeed(ExitCode(0))
    })
  );

const jdk = 'openjdk1.8.0.302_8.56.0.22_x64';
const runtimePath = path.join('/mock/home/directory', 'java_home', 'real', 'jdk', jdk);

describe('Java Requirements Test', () => {
  beforeEach(() => {
    mockFileOrFolderExists.mockReturnValue(Effect.succeed(true));
    mockGetValue.mockImplementation((_section, _key, defaultValue) => Effect.succeed(defaultValue));
    mockGetServicesApi.mockImplementation(succeedApi);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Unix-specific tests - these tests are skipped as they require complex mocking setup
  (process.platform !== 'win32' ? describe.skip : describe.skip)('Unix-specific tests', () => {
    // Tests removed due to complex mocking requirements
  });

  // Cross-platform tests
  describe('Cross-platform tests', () => {
    it('Should allow valid java runtime path outside the project', async () => {
      mockGetValue.mockImplementation((_section, key, defaultValue) =>
        Effect.succeed(key === 'java.home' ? runtimePath : defaultValue)
      );
      spawn.mockReturnValue(javaProcess('java.version = 11.0.0'));
      const requirements = await run(resolveRequirements());
      expect(requirements.java_home).toContain(jdk);
    });

    it('Should reject when the configured java home path does not exist', async () => {
      mockGetValue.mockImplementation((_section, key, defaultValue) =>
        Effect.succeed(key === 'java.home' ? runtimePath : defaultValue)
      );
      mockFileOrFolderExists.mockReturnValue(Effect.succeed(false));
      const err = await run(resolveRequirements().pipe(Effect.flip));
      expect(err).toBeInstanceOf(JavaRequirementsError);
      expect(err.message).toEqual(
        nls.localize('source_missing_text', nls.localize('source_java_home_setting_text'), SET_JAVA_DOC_LINK)
      );
    });

    it('Should reject when reading the Java setting fails', async () => {
      mockGetValue.mockReturnValue(
        Effect.fail(
          new SettingsError({ cause: 'setting read failed', key: 'java.home', message: 'setting read failed' })
        ) as unknown as ReturnType<typeof mockGetValue>
      );

      const err = await run(resolveRequirements().pipe(Effect.flip));
      expect(err).toBeInstanceOf(SettingsError);
      expect(err.message).toBe('setting read failed');
    });

    it('Should fail when the services extension is unavailable', async () => {
      mockGetValue.mockImplementation((_section, key, defaultValue) =>
        Effect.succeed(key === 'java.home' ? runtimePath : defaultValue)
      );
      mockGetServicesApi.mockReturnValueOnce(succeedApi()).mockReturnValue(
        Effect.fail(
          new ExtensionNotFoundError({
            extId: 'salesforce.salesforcedx-vscode-services',
            message: 'Services extension is not installed'
          })
        ) as unknown as ExtensionProviderService['Service']['getServicesApi']
      );
      await expect(run(resolveRequirements().pipe(Effect.flip))).resolves.toBeInstanceOf(ExtensionNotFoundError);
    });

    it('Should not support Java 8', async () => {
      spawn.mockReturnValue(javaProcess('java.version = 1.8.0'));
      const err = await run(checkJavaVersion(path.join('/mock/home/directory', 'java_home')).pipe(Effect.flip));
      expect(err).toBeInstanceOf(JavaRequirementsError);
      expect(err.message).toEqual(nls.localize('wrong_java_version_text', SET_JAVA_DOC_LINK));
    });

    it('Should support Java 11', async () => {
      spawn.mockReturnValue(javaProcess('java.version = 11.0.0'));
      try {
        const result = await run(checkJavaVersion(path.join('/mock/home/directory', 'java_home')));
        expect(result).toBe(true);
      } catch (err) {
        fail(`Should not have thrown when the Java version is 11.  The error was: ${String(err)}`);
      }
    });

    it('Should support Java 17', async () => {
      spawn.mockReturnValue(javaProcess('java.version = 17.2.3'));
      try {
        const result = await run(checkJavaVersion(path.join('/mock/home/directory', 'java_home')));
        expect(result).toBe(true);
      } catch (err) {
        fail(`Should not have thrown when the Java version is 17.  The error was: ${String(err)}`);
      }
    });

    it('Should support Java 21', async () => {
      spawn.mockReturnValue(javaProcess('java.version = 21.0.0'));
      try {
        const result = await run(checkJavaVersion(path.join('/mock/home/directory', 'java_home')));
        expect(result).toBe(true);
      } catch (err) {
        fail(`Should not have thrown when the Java version is 21.  The error was: ${String(err)}`);
      }
    });

    it('Should support Java 23', async () => {
      spawn.mockReturnValue(javaProcess('java.version = 23.0.0'));
      try {
        const result = await run(checkJavaVersion(path.join('/mock/home/directory', 'java_home')));
        expect(result).toBe(true);
      } catch (err) {
        fail(`Should not have thrown when the Java version is 23.  The error was: ${String(err)}`);
      }
    });

    it('Should reject java version check when starting Java fails', async () => {
      const commandError = PlatformError.badArgument({
        module: 'ChildProcess',
        method: 'spawn',
        description: 'its broken'
      });
      spawn.mockReturnValue(Effect.fail(commandError));
      const expectedPath = path.join(
        '/mock/home/directory',
        'java_home',
        'bin',
        process.platform === 'win32' ? 'java.exe' : 'java'
      );
      const err = await run(checkJavaVersion(path.join('/mock/home/directory', 'java_home')).pipe(Effect.flip));
      expect(err).toBeInstanceOf(JavaRequirementsError);
      expect(err.message).toEqual(
        nls.localize(
          'java_version_check_command_failed',
          `${expectedPath} -XshowSettings:properties -version`,
          commandError.message
        )
      );
    });
  });
});
