/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  TargetOrgRef,
  DefaultOrgInfoSchema,
  TraceFlagItemStruct,
  TraceFlagService
} from '@salesforce/vscode-services/v2';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Option from 'effect/Option';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { provideTraceFlagsCodeLens } from '../../../src/traceFlags/traceFlagsCodeLensProvider';
import { debugLevel } from './debugLevelFixture';

const levels = [debugLevel, { ...debugLevel, id: '7dl000000000002', developerName: 'AnotherLevel' }];

const lensesFor = (active: boolean) => {
  const text = JSON.stringify(
    {
      traceFlags: {
        DEVELOPER_LOG: active
          ? [
              {
                id: '7tf000000000001',
                debugLevelId: debugLevel.id,
                debugLevelName: debugLevel.developerName,
                logType: 'DEVELOPER_LOG',
                expirationDate: '2099-01-01T00:00:00.000Z',
                isActive: true
              }
            ]
          : [],
        USER_DEBUG: []
      },
      debugLevels: levels
    },
    undefined,
    2
  );
  const document = {
    getText: () => text,
    positionAt: (offset: number) => new vscode.Position(text.slice(0, offset).split('\n').length - 1, 0)
  } as vscode.TextDocument;
  return Effect.gen(function* () {
    const ref = yield* SubscriptionRef.make(
      Schema.decodeUnknownSync(DefaultOrgInfoSchema)({ userId: '005000000000001' })
    );
    return yield* provideTraceFlagsCodeLens(document, {} as vscode.CancellationToken).pipe(
      Effect.provideService(TargetOrgRef, ref),
      Effect.provideService(ExtensionProviderService, {
        getServicesApi: Effect.succeed({
          v2: {
            services: {
              TraceFlagItemStruct,
              TargetOrgRef,
              DefaultOrgInfoSchema,
              TraceFlagService
            }
          }
        })
      } as unknown as ExtensionProviderService['Service']),
      Effect.provideService(TraceFlagService, {
        getTraceFlagForUser: () => Effect.succeed(Option.none())
      } as unknown as TraceFlagService['Service'])
    );
  })
    .pipe(Effect.runPromise)
    .then(lenses => ({ lenses, text }));
};

describe('trace-flags DebugLevel CodeLens', () => {
  it.each([false, true])('places Edit Levels… beside Remove on every record (active flag: %s)', async active => {
    const { lenses, text } = await lensesFor(active);
    const edits = lenses.filter(lens => lens.command?.command === 'sf.apex.traceFlags.editDebugLevel');

    expect(edits).toHaveLength(2);
    expect(edits.map(lens => lens.command?.arguments)).toEqual(levels.map(level => [level.id]));
    edits.forEach((lens, index) => {
      const line = text.split('\n').findIndex(value => value.includes(`"id": "${levels[index].id}"`));
      expect(lens.range).toEqual(new vscode.Range(line, 0, line, 0));
      expect(lens.command?.title).toBe('Edit Levels…');
      expect(lenses).toContainEqual(
        expect.objectContaining({
          range: lens.range,
          command: expect.objectContaining({
            command: 'sf.apex.traceFlags.deleteDebugLevelForId',
            arguments: [levels[index].id]
          })
        })
      );
    });
    const collectionLine = text.split('\n').findIndex(value => value.includes('"debugLevels"'));
    expect(lenses).toContainEqual(
      expect.objectContaining({
        range: new vscode.Range(collectionLine, 0, collectionLine, 0),
        command: expect.objectContaining({ command: 'sf.apex.traceFlags.createLogLevel' })
      })
    );
    expect(lenses.filter(lens => lens.command?.command === 'sf.apex.traceFlags.changeDebugLevel')).toHaveLength(
      active ? 1 : 0
    );
  });
});
