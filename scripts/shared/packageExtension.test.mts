/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Command } from '@effect/platform/Command';
import * as CommandExecutor from '@effect/platform/CommandExecutor';
import * as FileSystem from '@effect/platform/FileSystem';
import * as Path from '@effect/platform/Path';
import * as NodeContext from '@effect/platform-node/NodeContext';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { expect, it } from 'vitest';
import { packageExtension } from './packageExtension.mts';

const JsonObject = Schema.parseJson(Schema.Record({ key: Schema.String, value: Schema.Unknown }));

it.each([
  { registry: true, local: false, prerelease: false, fail: false },
  { registry: false, local: true, prerelease: false, fail: false },
  { registry: true, local: true, prerelease: true, fail: false },
  { registry: false, local: true, prerelease: true, fail: true }
])('stages packaging without workspace dependencies: %j', options =>
  Layer.build(NodeContext.layer).pipe(
    Effect.flatMap(context =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const executor = yield* CommandExecutor.CommandExecutor;
        const directory = yield* fs.makeTempDirectoryScoped();
        const extension = path.join(directory, 'extension');
        const localPackage = path.join(directory, 'plugin');
        yield* fs.makeDirectory(extension);
        yield* fs.makeDirectory(path.join(localPackage, 'dist'), { recursive: true });
        yield* fs.writeFileString(path.join(extension, 'readme.md'), 'Extension asset');
        yield* fs.writeFileString(path.join(localPackage, 'dist/index.cjs'), 'module.exports = () => ({});');
        yield* fs.writeFileString(
          path.join(localPackage, 'package.json'),
          yield* Schema.encode(JsonObject)({
            name: '@fixture/plugin',
            version: '1.2.3',
            main: 'dist/index.cjs',
            browser: 'dist/index.mjs',
            license: 'BSD-3-Clause',
            devDependencies: { unpublished: '*' }
          })
        );
        yield* fs.writeFileString(
          path.join(extension, 'package.json'),
          yield* Schema.encode(JsonObject)({
            name: 'fixture',
            version: '1.0.0',
            main: 'out/index.js',
            dependencies: { workspace: '*' },
            contributes: { debuggers: [{ program: 'old.js' }] },
            packaging: {
              assets: ['readme.md', 'optional-missing'],
              packageUpdates: {
                main: 'dist/index.js',
                scripts: {},
                devDependencies: {},
                dependencies: options.registry ? { registered: '1.0.0' } : {}
              },
              debuggers: ['dist/debugger.js'],
              bundledLocalPackages: options.local ? [{ directory: '../plugin', assets: ['dist'] }] : []
            }
          })
        );
        const commands: string[] = [];
        const result = yield* packageExtension(extension).pipe(
          Effect.provideService(CommandExecutor.CommandExecutor, {
            ...executor,
            exitCode: Effect.fn('test.packagingCommand')(function* (command: Command) {
              if (command._tag !== 'StandardCommand') return yield* Effect.dieMessage('Expected a standard command');
              const cwd = yield* Option.match(command.cwd, {
                onNone: () => Effect.dieMessage('Expected staging working directory'),
                onSome: Effect.succeed
              });
              const manifest = yield* fs
                .readFileString(path.join(cwd, 'package.json'))
                .pipe(Effect.flatMap(Schema.decode(JsonObject)));
              commands.push(command.command);
              expect(manifest).toMatchObject({
                main: 'dist/index.js',
                contributes: { debuggers: [{ program: 'dist/debugger.js' }] }
              });
              expect(manifest.packaging).toBeUndefined();
              expect(yield* fs.readFileString(path.join(cwd, 'readme.md'))).toBe('Extension asset');
              if (command.command === 'npm') {
                expect(manifest.dependencies).toEqual({ registered: '1.0.0' });
                expect(yield* fs.exists(path.join(cwd, 'node_modules/@fixture/plugin'))).toBe(false);
                expect(command.args).toEqual(['install', '--no-audit', '--no-fund', '--ignore-scripts']);
              } else {
                expect(command.command).toBe(process.execPath);
                expect(command.args.includes('--pre-release')).toBe(options.prerelease);
                expect(command.args).not.toContain('--no-dependencies');
                expect(manifest.dependencies).toEqual({
                  ...(options.registry ? { registered: '1.0.0' } : {}),
                  ...(options.local ? { '@fixture/plugin': '1.2.3' } : {})
                });
                if (options.local) {
                  const plugin = path.join(cwd, 'node_modules/@fixture/plugin');
                  expect((yield* fs.stat(plugin)).type).toBe('Directory');
                  expect(yield* fs.readFileString(path.join(plugin, 'dist/index.cjs'))).toContain('module.exports');
                  expect(
                    yield* fs
                      .readFileString(path.join(plugin, 'package.json'))
                      .pipe(Effect.flatMap(Schema.decode(JsonObject)))
                  ).toEqual({
                    name: '@fixture/plugin',
                    version: '1.2.3',
                    main: 'dist/index.cjs',
                    browser: 'dist/index.mjs',
                    license: 'BSD-3-Clause'
                  });
                }
                yield* fs.writeFileString(path.join(cwd, 'fixture.vsix'), 'packaged extension');
              }
              return CommandExecutor.ExitCode(options.fail ? 1 : 0);
            }, Effect.orDie)
          }),
          Effect.withConfigProvider(
            ConfigProvider.fromMap(
              new Map([
                ['VSCODE_EXTENSION_BUILD_LOCATION', directory],
                ['VSCE_PRE_RELEASE', String(options.prerelease)]
              ])
            )
          ),
          Effect.scoped,
          Effect.exit
        );
        expect(Exit.isFailure(result)).toBe(options.fail);
        expect(commands).toHaveLength(options.registry ? 2 : 1);
        expect((yield* fs.readDirectory(directory)).filter(name => name.startsWith('.vsix-'))).toEqual([]);
        expect(yield* fs.exists(path.join(extension, 'fixture.vsix'))).toBe(!options.fail);
      }).pipe(Effect.provide(context))
    ),
    Effect.scoped,
    Effect.runPromise
  )
);
