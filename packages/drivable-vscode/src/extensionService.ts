/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { DrivableVscodeExtension } from './schemas';
import * as Command from '@effect/platform/Command';
import * as FileSystem from '@effect/platform/FileSystem';
import * as Path from '@effect/platform/Path';
import { executeCommand, prepareVsixExtensions } from '@salesforce/playwright-vscode-ext';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { DRIVABLE_VSCODE_EXTENSION_DIRS } from './constants';
import { DrivableVscodeExtensionError } from './errors';

const RequiredExtensionPackageJsonSchema = Schema.Struct({
  name: Schema.String,
  publisher: Schema.String,
  version: Schema.String
});
const decodeExtensionPackage = Schema.decodeUnknown(Schema.parseJson(RequiredExtensionPackageJsonSchema));

export class ExtensionService extends Effect.Service<ExtensionService>()('DrivableVscode/ExtensionService', {
  accessors: true,
  dependencies: [Layer.service(FileSystem.FileSystem), Layer.service(Path.Path)],
  effect: Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const resolveDevExtension = Effect.fn('ExtensionService.resolveDevExtension')(function* (
      repoRoot: string,
      directory: string
    ) {
      const packagePath = path.join(repoRoot, 'packages', directory, 'package.json');
      const extensionPackage = yield* fs.readFileString(packagePath).pipe(Effect.flatMap(decodeExtensionPackage));
      return {
        directory,
        id: `${extensionPackage.publisher}.${extensionPackage.name}`,
        version: extensionPackage.version,
        mode: 'dev' as const,
        path: path.join(repoRoot, 'packages', directory)
      };
    });
    const resolveDev = Effect.fn('ExtensionService.resolveDev')(function* (repoRoot: string) {
      return yield* Effect.forEach(DRIVABLE_VSCODE_EXTENSION_DIRS, directory =>
        resolveDevExtension(repoRoot, directory)
      ).pipe(
        Effect.mapError(
          cause =>
            new DrivableVscodeExtensionError({
              message: 'Failed to resolve canonical development extensions',
              cause: getErrorMessage(cause)
            })
        )
      );
    });

    const resolveVsix = Effect.fn('ExtensionService.resolveVsix')(function* (
      repoRoot: string,
      vscodeExecutable: string
    ) {
      const prepared = yield* executeCommand(
        Command.make('npm run vscode:package').pipe(Command.runInShell(true), Command.workingDirectory(repoRoot)),
        Infinity
      ).pipe(
        Effect.zipRight(
          Effect.tryPromise({
            try: () =>
              prepareVsixExtensions({
                repoRoot,
                packageDirs: [...DRIVABLE_VSCODE_EXTENSION_DIRS],
                vscodeExecutable
              }),
            catch: getErrorMessage
          })
        ),
        Effect.mapError(
          cause =>
            new DrivableVscodeExtensionError({
              message: 'Failed to prepare canonical VSIX extensions',
              cause: getErrorMessage(cause)
            })
        )
      );
      const directoryById = new Map(
        DRIVABLE_VSCODE_EXTENSION_DIRS.map(directory => [directory.toLowerCase(), directory])
      );
      return {
        extensionsDir: prepared.extensionsDir,
        extensions: prepared.extensions.map(
          extension =>
            ({
              directory: directoryById.get(extension.id.replace(/^salesforce\./u, '').toLowerCase()) ?? extension.id,
              id: extension.id,
              version: extension.version,
              mode: 'vsix' as const,
              path: extension.vsixPath,
              hash: extension.sha256
            }) satisfies DrivableVscodeExtension
        )
      };
    });
    return { resolveDev, resolveVsix };
  })
}) {}
