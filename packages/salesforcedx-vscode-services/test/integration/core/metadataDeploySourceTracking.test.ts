/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { RequestStatus } from '@salesforce/source-deploy-retrieve';
import { SourceTracking } from '@salesforce/source-tracking';
import { MetadataDeployService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import { MetadataOperationFixture, metadataOperationFixtureLayer } from '../../unit/support/metadataOperation.js';
import { deployId as id, deployResponse } from '../../unit/support/metadataOperationResponses.js';

it.layer(
  metadataOperationFixtureLayer({
    tracksSource: true,
    sourceMembers: [
      {
        MemberIdOrName: 'Remote',
        MemberType: 'ApexClass',
        MemberName: 'Remote',
        IsNameObsolete: false,
        IsNewMember: true,
        RevisionCounter: 1,
        ChangedBy: '005000000000001',
        LastModifiedDate: '2026-10-30T00:00:00.000Z'
      }
    ]
  }),
  { buildPerTest: true, excludeTestServices: true }
)(effectTest => {
  effectTest.effect.each([RequestStatus.Succeeded, RequestStatus.SucceededPartial])(
    'consumes %s and updates tracking while cancellation never settles',
    (status, { expect }) =>
      Effect.gen(function* () {
        const fixture = yield* MetadataOperationFixture;
        const cancellation = Promise.withResolvers<{ id: string; done: boolean }>();
        const polled = Promise.withResolvers<ReturnType<typeof deployResponse>>();
        vi.spyOn(fixture.connection.metadata, 'deploy').mockResolvedValue({ id, done: false, state: 'Queued' });
        const entered = Promise.withResolvers<void>();
        vi.spyOn(fixture.connection.metadata, 'checkDeployStatus').mockImplementationOnce(() => {
          entered.resolve();
          return polled.promise;
        });
        const cancelEntered = Promise.withResolvers<void>();
        vi.spyOn(fixture.connection.metadata, 'cancelDeploy').mockImplementation(() => {
          cancelEntered.resolve();
          return cancellation.promise;
        });
        const update = vi.spyOn(SourceTracking.prototype, 'updateTrackingFromDeploy');
        const result = yield* MetadataDeployService.use(service => service.deploy(fixture.components)).pipe(
          Effect.forkScoped
        );
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            cancellation.resolve({ id, done: true });
            polled.resolve(deployResponse(status));
          }).pipe(Effect.andThen(Fiber.await(result)))
        );
        yield* Effect.promise(() => entered.promise);
        fixture.requestCancel();
        yield* Effect.promise(() => cancelEntered.promise);
        polled.resolve(deployResponse(status));
        yield* Effect.promise(() => expect.poll(() => update.mock.calls.length).toBe(1));
        expect((yield* Fiber.join(result)).response.status).toBe(status);
        expect(fixture.listenerDisposals()).toBe(1);
      })
  );
});
