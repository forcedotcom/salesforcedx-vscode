/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Ref from 'effect/Ref';
import * as Scope from 'effect/Scope';
import type ts from 'typescript/lib/tsserverlibrary.js';
import { installCompanions, type Companions } from './companions.js';
import { createLanguageService } from './languageService.js';

const init: ts.server.PluginModuleFactory = ({ typescript }) => {
  const projects = Effect.runSync(Ref.make<readonly Companions[]>([]));
  return {
    create: info =>
      Effect.runSync(
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          const state = yield* installCompanions(typescript, info).pipe(Scope.extend(scope));
          yield* Ref.update(projects, current => [...current, state]);
          return {
            ...createLanguageService(state, typescript),
            dispose: () => {
              Effect.runSync(
                Ref.update(projects, current => current.filter(project => project !== state)).pipe(
                  Effect.andThen(Scope.close(scope, Exit.void))
                )
              );
              info.languageService.dispose();
            }
          };
        })
      ),
    onConfigurationChanged: (value: unknown) =>
      projects.pipe(
        Ref.get,
        Effect.flatMap(current => Effect.forEach(current, project => project.configure(value))),
        Effect.runSync
      )
  };
};

export default init;
