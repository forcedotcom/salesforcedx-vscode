/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Command from '@effect/platform/Command';
import * as FileSystem from '@effect/platform/FileSystem';
import * as Path from '@effect/platform/Path';
import * as NodeContext from '@effect/platform-node/NodeContext';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { commandFailed } from '../commandOutput.mts';
import { vsceCommand } from './vsceCommand.mts';

const JsonObject = Schema.parseJson(Schema.Record({ key: Schema.String, value: Schema.Unknown }));

// Stage only extension assets and the bundled plugin, never workspace node_modules.
// VSCE's --no-dependencies excludes node_modules before .vscodeignore is evaluated.
const packageAuraVsix = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lightningPackageDirectory = path.resolve('packages/salesforcedx-vscode-lightning');
  const auraPluginPackageDirectory = path.resolve('packages/aura-typescript-plugin');
  const vsixStagingDirectory = yield* fs.makeTempDirectoryScoped({
    directory: path.resolve('.'),
    prefix: '.aura-vsix-'
  });
  const manifest = yield* fs
    .readFileString(path.join(lightningPackageDirectory, 'package.json'))
    .pipe(Effect.flatMap(Schema.decode(JsonObject)));
  const pluginManifest = yield* fs
    .readFileString(path.join(auraPluginPackageDirectory, 'package.json'))
    .pipe(Effect.flatMap(Schema.decode(JsonObject)));
  yield* Effect.forEach(
    [
      'dist',
      'images',
      'syntaxes',
      'LICENSE.txt',
      'README.md',
      'OSSREADME.json',
      'package.nls.json',
      'package.nls.ja.json'
    ],
    file => fs.copy(path.join(lightningPackageDirectory, file), path.join(vsixStagingDirectory, file))
  );
  yield* fs.writeFileString(
    path.join(vsixStagingDirectory, 'package.json'),
    yield* Schema.encode(JsonObject)({
      ...manifest,
      scripts: {},
      devDependencies: {},
      dependencies: { '@salesforce/aura-typescript-plugin': pluginManifest.version }
    })
  );
  const stagedPluginDirectory = path.join(vsixStagingDirectory, 'node_modules/@salesforce/aura-typescript-plugin');
  yield* fs.makeDirectory(stagedPluginDirectory, { recursive: true });
  yield* fs.copy(path.join(auraPluginPackageDirectory, 'dist'), path.join(stagedPluginDirectory, 'dist'));
  yield* fs.writeFileString(
    path.join(stagedPluginDirectory, 'package.json'),
    yield* Schema.encode(JsonObject)({
      name: pluginManifest.name,
      version: pluginManifest.version,
      main: pluginManifest.main,
      browser: pluginManifest.browser,
      type: pluginManifest.type,
      license: pluginManifest.license
    })
  );
  yield* fs.writeFileString(path.join(vsixStagingDirectory, '.vscodeignore'), '**/*.map\ndist/*-metafile.json\n');
  const args = [
    'package',
    '--no-yarn',
    '--allow-package-all-secrets',
    '--out',
    path.join(lightningPackageDirectory, `salesforcedx-vscode-lightning-${String(manifest.version)}.vsix`),
    ...(process.argv.includes('--pre-release') ? ['--pre-release'] : [])
  ];
  const exitCode = yield* vsceCommand(args).pipe(
    Effect.flatMap(command =>
      command.pipe(
        Command.workingDirectory(vsixStagingDirectory),
        Command.stdout('inherit'),
        Command.stderr('inherit'),
        Command.exitCode
      )
    )
  );
  if (exitCode !== 0) return yield* commandFailed('vsce', args, Number(exitCode), 'Aura VSIX packaging failed');
}).pipe(Effect.scoped, Effect.provide(NodeContext.layer));

await Effect.runPromise(packageAuraVsix);
