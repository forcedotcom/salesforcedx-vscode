/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { it } from '@effect/vitest';
import { CliId, ExtensionContextServiceLayer, OrgId, TargetOrgRef } from '@salesforce/vscode-services/v2';
import * as Cause from 'effect/Cause';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import type { ExtensionContext } from 'vscode';
import { orgLayers, OrgChanges } from '../../../src/core/defaultOrgRef';
import * as cliTelemetryModule from '../../../src/observability/cliTelemetry';
import { seedTelemetryIdentities } from '../../../src/observability/seedTelemetryIdentities';
import { UNAUTHENTICATED_USER } from '../../../src/observability/webUserId';

const PERSISTED_CLI_ID = '11111111-1111-4111-8111-111111111111';
const CLI_FROM_SF = '22222222-2222-4222-8222-222222222222';
const GENERATED_CLI_ID = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
const brandedCliId = (value: string) => Schema.decodeUnknownSync(CliId)(value);

type GlobalState = Map<string, string>;

const buildContextService = (state: GlobalState) => {
  const update = vi.fn(async (key: string, value: string) => {
    state.set(key, value);
  });
  const get = vi.fn(<T>(key: string): T | undefined => state.get(key) as T | undefined);
  const ctx = {
    extension: { packageJSON: { displayName: 'Services' } },
    globalState: { get, update }
  } as unknown as ExtensionContext;
  return { update, get, layer: ExtensionContextServiceLayer(ctx) };
};

describe('seedTelemetryIdentities', () => {
  const randomBytes = vi.fn((size: number) => new Uint8Array(size).fill(0xff));
  const identityLayer = Layer.merge(
    orgLayers,
    Layer.succeed(SecureRandom.SecureRandom, SecureRandom.make(randomBytes))
  );

  beforeEach(() => {
    randomBytes.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.layer(identityLayer, { buildPerTest: true })(effectTest => {
    effectTest.effect.each(['desktop', 'web'])(
      '%s uses cliId from globalState without generating or invoking sf telemetry',
      (platform, { expect }) =>
        Effect.gen(function* () {
          vi.stubEnv('ESBUILD_PLATFORM', platform);
          const cliSpy = vi.spyOn(cliTelemetryModule, 'getCliId');
          const state: GlobalState = new Map([['telemetryUserId', PERSISTED_CLI_ID]]);
          const { update, layer } = buildContextService(state);

          yield* seedTelemetryIdentities().pipe(Effect.provide(layer));
          const info = yield* TargetOrgRef.use(SubscriptionRef.get);
          expect(info.cliId).toBe(PERSISTED_CLI_ID);
          expect(info.webUserId).toBe(UNAUTHENTICATED_USER);
          expect(update).toHaveBeenCalledWith('telemetryWebUserId', UNAUTHENTICATED_USER);
          expect(update).not.toHaveBeenCalledWith('telemetryUserId', expect.anything());
          expect(cliSpy).not.toHaveBeenCalled();
          expect(randomBytes).not.toHaveBeenCalled();
        })
    );

    effectTest.effect('desktop falls back to getCliId when globalState empty', ({ expect }) =>
      Effect.gen(function* () {
        vi.stubEnv('ESBUILD_PLATFORM', undefined);
        vi.spyOn(cliTelemetryModule, 'getCliId').mockReturnValue(
          Effect.succeed(Option.some(brandedCliId(CLI_FROM_SF)))
        );
        const state: GlobalState = new Map();
        const { update, layer } = buildContextService(state);

        yield* seedTelemetryIdentities().pipe(Effect.provide(layer));

        expect(update).toHaveBeenCalledWith('telemetryUserId', CLI_FROM_SF);
        expect(randomBytes).not.toHaveBeenCalled();
      })
    );

    effectTest.effect('desktop generates UUID when getCliId returns None', ({ expect }) =>
      Effect.gen(function* () {
        vi.stubEnv('ESBUILD_PLATFORM', undefined);
        vi.spyOn(cliTelemetryModule, 'getCliId').mockReturnValue(Effect.succeed(Option.none()));
        const state: GlobalState = new Map();
        const { update, layer } = buildContextService(state);

        yield* seedTelemetryIdentities().pipe(Effect.provide(layer));

        expect(state.get('telemetryUserId')).toBe(GENERATED_CLI_ID);
        expect(update).toHaveBeenCalledWith('telemetryUserId', GENERATED_CLI_ID);
        expect(randomBytes).toHaveBeenCalledExactlyOnceWith(16);
      })
    );

    effectTest.effect('web generates UUID without invoking sf telemetry', ({ expect }) =>
      Effect.gen(function* () {
        vi.stubEnv('ESBUILD_PLATFORM', 'web');
        const cliSpy = vi.spyOn(cliTelemetryModule, 'getCliId');
        const state: GlobalState = new Map();
        const { update, layer } = buildContextService(state);
        const seed = seedTelemetryIdentities().pipe(Effect.provide(layer));

        yield* seed;

        expect(cliSpy).not.toHaveBeenCalled();
        expect(state.get('telemetryUserId')).toBe(GENERATED_CLI_ID);
        expect(update).toHaveBeenCalledWith('telemetryUserId', GENERATED_CLI_ID);
        expect(randomBytes).toHaveBeenCalledExactlyOnceWith(16);

        update.mockClear();
        yield* seed;
        expect(update).not.toHaveBeenCalled();
        expect(randomBytes).toHaveBeenCalledTimes(1);
        const changes = yield* OrgChanges;
        expect(yield* changes.snapshot).toEqual({
          cliId: GENERATED_CLI_ID,
          webUserId: UNAUTHENTICATED_USER
        });
      })
    );

    effectTest.effect('rejects invalid stored cliId without replacing it', ({ expect }) =>
      Effect.gen(function* () {
        const cliSpy = vi.spyOn(cliTelemetryModule, 'getCliId');
        const state: GlobalState = new Map([['telemetryUserId', 'invalid-cli-id']]);
        const { update, layer } = buildContextService(state);

        const exit = yield* seedTelemetryIdentities().pipe(Effect.provide(layer), Effect.exit);
        expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Error);

        expect(state.get('telemetryUserId')).toBe('invalid-cli-id');
        expect(update).not.toHaveBeenCalled();
        expect(cliSpy).not.toHaveBeenCalled();
        expect(randomBytes).not.toHaveBeenCalled();
      })
    );

    effectTest.effect('preserves existing webUserId when already present', ({ expect }) =>
      Effect.gen(function* () {
        vi.stubEnv('ESBUILD_PLATFORM', undefined);
        vi.spyOn(cliTelemetryModule, 'getCliId').mockReturnValue(
          Effect.succeed(Option.some(brandedCliId(CLI_FROM_SF)))
        );
        const state: GlobalState = new Map([['telemetryWebUserId', 'sha256-existing']]);
        const { update, layer } = buildContextService(state);

        yield* seedTelemetryIdentities().pipe(Effect.provide(layer));

        expect(update).not.toHaveBeenCalledWith('telemetryWebUserId', expect.anything());
        const info = yield* TargetOrgRef.use(SubscriptionRef.get);
        expect(info.webUserId).toBe('sha256-existing');
      })
    );

    effectTest.effect('preserves the already populated org while seeding telemetry through its writer', ({ expect }) =>
      Effect.gen(function* () {
        const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
        const changes = yield* OrgChanges;
        yield* changes.update(() => Effect.succeed({ orgId, username: 'existing-user', alias: 'existing-alias' }));
        const { layer } = buildContextService(new Map([['telemetryUserId', PERSISTED_CLI_ID]]));
        yield* seedTelemetryIdentities().pipe(Effect.provide(layer));
        expect(yield* changes.snapshot).toEqual({
          orgId,
          username: 'existing-user',
          alias: 'existing-alias',
          cliId: PERSISTED_CLI_ID,
          webUserId: UNAUTHENTICATED_USER
        });
      })
    );
  });
});
