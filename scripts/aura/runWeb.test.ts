/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import * as Path from 'effect/Path';
import { isUndefined } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import rootPackage from '../../package.json';
import lightningPackage from '../../packages/salesforcedx-vscode-lightning/package.json';

const readWireitPackage = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      wireit: Schema.Record(
        Schema.String,
        Schema.Struct({
          dependencies: Schema.Union([Schema.String, Schema.Struct({ script: Schema.String })]).pipe(
            Schema.Array,
            Schema.optional
          ),
          output: Schema.String.pipe(Schema.Array, Schema.optional)
        })
      )
    })
  )
);

it('schedules only one bundle output writer per package throughout the run:web dependency graph', () =>
  Layer.build(NodeServices.layer).pipe(
    Effect.flatMap(context =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const graph = yield* Ref.make({
          pending: [{ directory: path.resolve(__dirname, '../..'), script: 'run:web' }],
          visited: new Set<string>(),
          writers: new Map<string, string[]>()
        });
        const { writers } = yield* Ref.get(graph).pipe(
          Effect.flatMap(state =>
            Effect.gen(function* () {
              const [current, ...pending] = state.pending;
              if (isUndefined(current)) return { ...state, pending };
              const { directory, script } = current;
              const id = `${directory}:${script}`;
              if (state.visited.has(id)) return { ...state, pending };
              const task = readWireitPackage(yield* fileSystem.readFileString(path.resolve(directory, 'package.json')))
                .wireit[script];
              const updatedWriters = new Map(state.writers);
              task.output
                ?.filter(output => /^dist(?:\/\*\*)?$/.test(output))
                .forEach(() => {
                  updatedWriters.set(directory, [...(updatedWriters.get(directory) ?? []), script]);
                });
              const dependencies = task.dependencies?.map(dependency => {
                const name = typeof dependency === 'string' ? dependency : dependency.script;
                const separator = name.indexOf(':');
                return name.startsWith('.')
                  ? {
                      directory: path.resolve(directory, name.slice(0, separator)),
                      script: name.slice(separator + 1)
                    }
                  : { directory, script: name };
              });
              return {
                pending: [...pending, ...(dependencies ?? [])],
                visited: new Set([...state.visited, id]),
                writers: updatedWriters
              };
            })
          ),
          Effect.tap(next => Ref.set(graph, next)),
          Effect.repeat({ until: next => next.pending.length === 0 })
        );
        expect([...writers.entries()].filter(([, scripts]) => scripts.length > 1)).toEqual([]);
      }).pipe(Effect.provide(context))
    ),
    Effect.scoped,
    Effect.runPromise
  ));

it('loads the source Aura browser extension and builds its browser runtime in run:web', () => {
  const launcher = rootPackage.wireit['run:web'];
  const extensions = [...launcher.command.matchAll(/--extension(?:Development)?Path(?:=|\s+)(\S+)/g)].map(
    match => match[1]
  );
  expect(extensions).toContain('packages/salesforcedx-vscode-lightning');
  // Preserve the existing browser auth behavior; COI/JS semantics are a separate concern.
  expect(launcher.command.split(/\s+/)).toContain('--browserOption=--disable-web-security');
  expect(launcher.command.split(/\s+/)).not.toContain('--coi');
  expect(launcher.dependencies).toContain('./packages/salesforcedx-vscode-lightning:vscode:bundle:local');
  expect(lightningPackage.browser).toBe('./dist/web/index.js');
  expect(lightningPackage.wireit['vscode:bundle'].dependencies).toContain('../aura-typescript-plugin:bundle');
  expect(lightningPackage.wireit['vscode:bundle:local'].dependencies).toContain('../aura-typescript-plugin:bundle');
  expect(lightningPackage.wireit['vscode:bundle'].dependencies).toContain(
    '../salesforcedx-vscode-services:vscode:bundle'
  );
});
