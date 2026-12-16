/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Option from 'effect/Option';
import * as Path from 'effect/Path';
import { isNotUndefined } from 'effect/Predicate';
import * as ChildProcess from 'effect/process/ChildProcess';
import * as Schema from 'effect/Schema';
import { commandFailed } from '../commandOutput.mts';
import { vsceCommand } from './vsceCommand.mts';

const ObjectSchema = Schema.Record(Schema.String, Schema.Unknown);
const JsonObject = Schema.fromJsonString(ObjectSchema);
const Packaging = Schema.Struct({
  assets: Schema.Array(Schema.String),
  packageUpdates: ObjectSchema,
  debuggers: Schema.String.pipe(Schema.Array, Schema.optional),
  bundledLocalPackages: Schema.Struct({
    directory: Schema.String,
    assets: Schema.Array(Schema.String)
  }).pipe(Schema.Array, Schema.optional)
});
const LocalManifest = Schema.Struct({
  name: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
  main: Schema.optional(Schema.String),
  browser: Schema.optional(Schema.String),
  type: Schema.optional(Schema.String),
  license: Schema.optional(Schema.String)
});
const Dependencies = Schema.Record(Schema.String, Schema.String);

const runCommand = Effect.fn('packaging.runCommand')(function* (cwd: string, command: ChildProcess.StandardCommand) {
  const exitCode = yield* ChildProcess.make(command.command, command.args, {
    ...command.options,
    cwd,
    stdout: 'inherit',
    stderr: 'inherit'
  }).pipe(Effect.flatMap(process => process.exitCode));
  if (exitCode !== 0) return yield* commandFailed('packaging', [], Number(exitCode), 'Packaging command failed');
});

/** Stages extension assets outside the workspace so npm and VSCE never traverse pnpm links. */
export const packageExtension = Effect.fn('packageExtension')(function* (extensionDirectory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manifest = yield* fs
    .readFileString(path.join(extensionDirectory, 'package.json'))
    .pipe(Effect.flatMap(Schema.decodeEffect(JsonObject)));
  const packaging = yield* Schema.decodeUnknownEffect(Packaging)(manifest.packaging);
  const stagedDirectory = yield* fs.makeTempDirectoryScoped({
    directory: yield* Config.String('VSCODE_EXTENSION_BUILD_LOCATION').pipe(
      Config.option,
      Effect.map(Option.getOrUndefined)
    ),
    prefix: '.vsix-'
  });
  yield* Effect.forEach(
    packaging.assets,
    Effect.fn('packaging.copyAsset')(function* (asset) {
      const source = path.join(extensionDirectory, asset);
      if (yield* fs.exists(source)) yield* fs.copy(source, path.join(stagedDirectory, asset));
      else yield* Effect.log('Skipping missing packaging asset', source);
    })
  );
  const { packaging: _packaging, ...updatedManifest } = { ...manifest, ...packaging.packageUpdates };
  const stagedManifest = isNotUndefined(packaging.debuggers)
    ? {
        ...updatedManifest,
        contributes: {
          ...(yield* Schema.decodeUnknownEffect(ObjectSchema)(updatedManifest.contributes)),
          debuggers: (yield* Schema.decodeUnknownEffect(Schema.Array(ObjectSchema))(
            (yield* Schema.decodeUnknownEffect(Schema.Struct({ debuggers: Schema.Unknown }))(
              updatedManifest.contributes
            )).debuggers
          )).map((debuggerConfig, index) => ({
            ...debuggerConfig,
            program: packaging.debuggers?.[index] ?? debuggerConfig.program
          }))
        }
      }
    : updatedManifest;
  yield* fs.writeFileString(
    path.join(stagedDirectory, 'package.json'),
    yield* Schema.encodeEffect(JsonObject)(stagedManifest)
  );
  const registryDependencies = yield* Schema.decodeUnknownEffect(Dependencies)(stagedManifest.dependencies ?? {});
  if (Object.keys(registryDependencies).length > 0) {
    // Install registry dependencies before adding unpublished local packages; never run workspace lifecycle scripts.
    // Windows installs npm as a command shim. Only these fixed arguments use the shell; VSCE runs directly with Node.
    yield* runCommand(
      stagedDirectory,
      ChildProcess.make('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], {
        shell: process.platform === 'win32'
      })
    );
  }
  const localPackages = yield* Effect.forEach(
    packaging.bundledLocalPackages ?? [],
    Effect.fn('packaging.copyLocalPackage')(function* (localPackage) {
      const source = path.resolve(extensionDirectory, localPackage.directory);
      const localManifest = yield* fs
        .readFileString(path.join(source, 'package.json'))
        .pipe(Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(LocalManifest))));
      const destination = path.join(stagedDirectory, 'node_modules', localManifest.name);
      yield* fs.makeDirectory(destination, { recursive: true });
      yield* Effect.forEach(localPackage.assets, asset =>
        fs.copy(path.join(source, asset), path.join(destination, asset))
      );
      yield* fs.writeFileString(
        path.join(destination, 'package.json'),
        yield* Schema.encodeEffect(JsonObject)(localManifest)
      );
      return [localManifest.name, localManifest.version] as const;
    })
  );
  yield* fs.writeFileString(
    path.join(stagedDirectory, 'package.json'),
    yield* Schema.encodeEffect(JsonObject)({
      ...stagedManifest,
      dependencies: { ...registryDependencies, ...Object.fromEntries(localPackages) }
    })
  );
  const preRelease = yield* Config.Boolean('VSCE_PRE_RELEASE').pipe(Config.withDefault(false));
  yield* vsceCommand([
    'package',
    '--no-yarn',
    '--allow-package-all-secrets',
    ...(preRelease ? ['--pre-release'] : [])
  ]).pipe(Effect.flatMap(command => runCommand(stagedDirectory, command)));
  const files = (yield* fs.readDirectory(stagedDirectory)).filter(file => file.endsWith('.vsix'));
  if (files.length !== 1) return yield* commandFailed('vsce', [], 2, `Expected one VSIX; found ${files.length}`);
  yield* fs.copyFile(path.join(stagedDirectory, files[0]), path.join(extensionDirectory, files[0]));
});

export const packageExtensionCli = (extensionDirectory: string) =>
  packageExtension(extensionDirectory).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);
