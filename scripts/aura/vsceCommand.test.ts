/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as NodePath from '@effect/platform-node/NodePath';
import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import * as Path from 'effect/Path';
import * as Stream from 'effect/Stream';
import { fileURLToPath } from 'node:url';
import { vsceCommand } from '../shared/vsceCommand.mts';

it('starts the installed VSCE JavaScript CLI with Node', () =>
  Layer.build(NodeServices.layer).pipe(
    Effect.flatMap(context =>
      vsceCommand(['--version']).pipe(
        Effect.flatten,
        Effect.flatMap(process => process.stdout.pipe(Stream.decodeText, Stream.mkString)),
        Effect.provide(context)
      )
    ),
    Effect.scoped,
    Effect.tap(version => Effect.sync(() => expect(version.trim()).toMatch(/^\d+\.\d+\.\d+$/))),
    Effect.runPromise
  ));

it('resolves Windows package executables without URL encoding or .bin shims', () => {
  const readPaths: string[] = [];
  return vsceCommand(
    ['package', '--pre-release'],
    new URL('file:///D:/a/project%20one/node_modules/@vscode/vsce/package.json')
  ).pipe(
    Effect.provideService(
      FileSystem.FileSystem,
      FileSystem.makeNoop({
        readFileString: file => {
          readPaths.push(file);
          return Effect.succeed('{"bin":{"vsce":"vsce"}}');
        }
      })
    ),
    Effect.provideServiceEffect(
      Path.Path,
      Layer.build(NodePath.layerWin32).pipe(
        Effect.map(context => ({
          ...Context.get(context, Path.Path),
          // NodePath's URL conversion follows the host OS even with layerWin32.
          fromFileUrl: url => Effect.sync(() => fileURLToPath(url, { windows: true }))
        }))
      )
    ),
    Effect.scoped,
    Effect.tap(command =>
      Effect.sync(() => {
        expect(readPaths).toEqual(['D:\\a\\project one\\node_modules\\@vscode\\vsce\\package.json']);
        expect(command).toMatchObject({
          command: process.execPath,
          args: ['D:\\a\\project one\\node_modules\\@vscode\\vsce\\vsce', 'package', '--pre-release']
        });
      })
    ),
    Effect.runPromise
  );
});
