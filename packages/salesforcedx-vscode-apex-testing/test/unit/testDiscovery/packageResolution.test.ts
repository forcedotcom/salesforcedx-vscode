/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Mock as VitestMock } from 'vitest';
import type { ResolvedPackageInfo } from '../../../src/testDiscovery/schemas';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import {
  QueryService,
  TargetOrgRef,
  type DefaultOrgInfo,
  type QueryOptions,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import { PackageResolutionService } from '../../../src/testDiscovery/packageResolution';

// PackageResolutionService.resolve resolves the connection via ConnectionService.getConnection() and the
// org key via TargetOrgRef, both reached ambiently through ExtensionProviderService. The tests drive the
// service through a stub ExtensionProviderService layer; QueryService.query is the controllable seam.
// buildLayer() constructs a fresh V4 service instance (fresh Ref state) per run, so cache/unavailable state
// never leaks between tests. runWith resolves the service once and runs the whole program in one runtime,
// so multiple resolve() calls in one test share that instance's cache.
describe('PackageResolutionService', () => {
  let mockToolingQuery: VitestMock;
  let orgInfo: DefaultOrgInfo;

  beforeEach(() => {
    mockToolingQuery = vi.fn();
    orgInfo = { orgId: 'org123' as DefaultOrgInfo['orgId'], username: 'user@example.com' };
  });

  const buildLayer = () => {
    const mockApi = {
      v2: { services: { QueryService, TargetOrgRef } }
    } as unknown as SalesforceVSCodeServicesApiV2;
    const queryService = {
      query: <S extends Schema.ConstraintDecoder<unknown, never>>(options: QueryOptions, recordSchema: S) =>
        Effect.tryPromise({
          try: () => mockToolingQuery(options.soql) as Promise<{ records?: unknown[]; totalSize?: number }>,
          catch: (error: unknown) => (error instanceof Error ? error : new Error(String(error)))
        }).pipe(
          Effect.flatMap(result =>
            Schema.decodeUnknownEffect(
              Schema.Struct({
                totalSize: Schema.Number,
                records: Schema.Array(recordSchema)
              })
            )({ totalSize: result.totalSize ?? result.records?.length ?? 0, records: result.records ?? [] })
          ),
          Effect.map(page => ({ totalSize: page.totalSize, records: Stream.fromIterable(page.records ?? []) }))
        )
    } as unknown as QueryService['Service'];
    const ExtProviderLayer = Layer.succeed(ExtensionProviderService, {
      getServicesApi: Effect.succeed(mockApi)
    } as unknown as ExtensionProviderService['Service']);
    const serviceLayers = Layer.mergeAll(
      Layer.succeed(QueryService, queryService),
      Layer.effect(TargetOrgRef, SubscriptionRef.make<DefaultOrgInfo>(orgInfo))
    );
    return Layer.mergeAll(PackageResolutionService.layer, serviceLayers, ExtProviderLayer);
  };

  // The mock api provides ConnectionService/TargetOrgRef at runtime, but resolve's type still declares them
  // in R (via the static accessor types); erase R to never at the boundary, like apexTestExecutionService.test.
  const runWith = <A, E, R>(
    program: (svc: PackageResolutionService['Service']) => Effect.Effect<A, E, R>
  ): Promise<A> =>
    Effect.runPromise(PackageResolutionService.use(program).pipe(Effect.provide(buildLayer())) as Effect.Effect<A>);

  const resolve = (
    ids: string[],
    namespaces?: ReadonlyMap<string, Option.Option<string>>
  ): Promise<Map<string, ResolvedPackageInfo>> => runWith(svc => svc.resolve(ids, namespaces));

  it('returns empty map for empty class IDs', async () => {
    const result = await resolve([]);
    expect(result.size).toBe(0);
    expect(mockToolingQuery).not.toHaveBeenCalled();
  });

  it('queries Package2Member by SubjectId and selects SubscriberPackageId (not MetadataComponentId/Package2Id)', async () => {
    mockToolingQuery.mockResolvedValueOnce({ records: [] });
    await resolve(['01p000000000001AAA', '01p000000000002AAA']);
    const memberQuery = mockToolingQuery.mock.calls[0][0] as string;
    expect(memberQuery).toContain('FROM Package2Member');
    expect(memberQuery).toContain('WHERE SubjectId IN');
    expect(memberQuery).toContain('SubscriberPackageId');
    expect(memberQuery).not.toContain('MetadataComponentId');
    expect(memberQuery).not.toContain('Package2Id');
  });

  it('resolves 2GP package info via SubscriberPackageId join', async () => {
    mockToolingQuery
      .mockResolvedValueOnce({
        records: [{ Id: 'm1', SubjectId: '01p000000000001AAA', SubscriberPackageId: '033000000000001AAA' }]
      })
      .mockResolvedValueOnce({
        records: [{ Id: '0Ho000000000001AAA', Name: 'My Package', SubscriberPackageId: '033000000000001AAA' }]
      });
    const result = await resolve(['01p000000000001AAA']);
    expect(result.size).toBe(1);
    const info = result.get('01p000000000001AAA');
    expect(info?.package2Id).toBe('0Ho000000000001AAA');
    expect(info?.packageName).toBe('My Package');
    expect(mockToolingQuery).toHaveBeenCalledTimes(2);
    expect(mockToolingQuery.mock.calls[1][0]).toContain('WHERE SubscriberPackageId IN');
  });

  it('returns empty map (does not fail) when Package2Member query fails and no fallback namespace map', async () => {
    mockToolingQuery.mockRejectedValueOnce(new Error('Permission denied'));
    const result = await resolve(['01p000000000001AAA']);
    expect(result.size).toBe(0);
  });

  it('returns empty map (does not fail) when Package2 join query fails', async () => {
    mockToolingQuery
      .mockResolvedValueOnce({
        records: [{ Id: 'm1', SubjectId: '01p000000000001AAA', SubscriberPackageId: '033000000000001AAA' }]
      })
      .mockRejectedValueOnce(new Error('Package2 not found'));
    const result = await resolve(['01p000000000001AAA']);
    expect(result.size).toBe(0);
  });

  it('skips empty or invalid class IDs', async () => {
    mockToolingQuery.mockResolvedValueOnce({ records: [] });
    const result = await resolve(['', '01p000000000001AAA']);
    expect(result.size).toBe(0);
    expect(mockToolingQuery).toHaveBeenCalledWith(expect.stringContaining('01p000000000001AAA'));
    expect(mockToolingQuery).not.toHaveBeenCalledWith(expect.stringContaining("''"));
  });

  it('caches results for the same org (second call does not re-query)', async () => {
    mockToolingQuery
      .mockResolvedValueOnce({ records: [{ Id: 'm1', SubjectId: '01pAAA', SubscriberPackageId: '033AAA' }] })
      .mockResolvedValueOnce({ records: [{ Id: '0HoAAA', Name: 'Pkg', SubscriberPackageId: '033AAA' }] });
    const { first, callsAfterFirst, second } = await runWith(svc =>
      Effect.gen(function* () {
        const firstResult = yield* svc.resolve(['01pAAA']);
        const calls = mockToolingQuery.mock.calls.length;
        const secondResult = yield* svc.resolve(['01pAAA']);
        return { first: firstResult, callsAfterFirst: calls, second: secondResult };
      })
    );
    expect(first.size).toBe(1);
    expect(callsAfterFirst).toBe(2);
    expect(second.size).toBe(1);
    expect(mockToolingQuery).toHaveBeenCalledTimes(2);
  });

  it('resolves package via enumeration fallback when direct query returns no rows', async () => {
    const classId = '01p000000000003AAA';
    mockToolingQuery
      // direct member-by-SubjectId query: no rows
      .mockResolvedValueOnce({ records: [] })
      // fallback: Package2 list
      .mockResolvedValueOnce({
        records: [{ Id: '0Ho000000000002AAA', Name: 'Unlocked Package', SubscriberPackageId: '033000000000002AAA' }]
      })
      // fallback: Package2Member for that package by SubscriberPackageId
      .mockResolvedValueOnce({
        records: [{ Id: 'm1', SubjectId: classId, SubscriberPackageId: '033000000000002AAA' }]
      });
    const result = await resolve([classId]);
    expect(result.size).toBe(1);
    const info = result.get(classId);
    expect(info?.package2Id).toBe('0Ho000000000002AAA');
    expect(info?.packageName).toBe('Unlocked Package');
    expect(mockToolingQuery).toHaveBeenCalledTimes(3);
    expect(mockToolingQuery.mock.calls[1][0]).toContain('FROM Package2');
    expect(mockToolingQuery.mock.calls[2][0]).toContain('FROM Package2Member');
    expect(mockToolingQuery.mock.calls[2][0]).toContain('WHERE SubscriberPackageId =');
  });

  it('resolves from InstalledSubscriberPackage when Package2Member is unavailable and namespace map is provided', async () => {
    const classId = '01p000000000001AAA';
    mockToolingQuery
      .mockRejectedValueOnce({
        _tag: 'SoqlError',
        message: "sObject type 'Package2Member' is not supported.",
        errorCode: 'INVALID_TYPE'
      })
      .mockResolvedValueOnce({
        records: [
          {
            Id: '0Hi000000000001AAA',
            SubscriberPackageId: '033xx000000001AAA',
            SubscriberPackage: { NamespacePrefix: 'taf', Name: 'Trigger Actions Framework' }
          }
        ]
      });
    const classIdToNamespace = new Map<string, Option.Option<string>>([
      [classId, Option.some('taf')],
      ['01p000000000002AAA', Option.none()]
    ]);
    const result = await resolve([classId, '01p000000000002AAA'], classIdToNamespace);
    expect(result.size).toBe(1);
    const info = result.get(classId);
    expect(info?.packageName).toBe('Trigger Actions Framework');
    expect(info?.package2Id).toBe('033xx000000001AAA');
    expect(mockToolingQuery).toHaveBeenCalledTimes(2);
    expect(mockToolingQuery.mock.calls[1][0]).toContain('InstalledSubscriberPackage');
  });

  it('resolves no-namespace classes to the single no-namespace package (Skyline resolveNoNamespaceInstalledItem)', async () => {
    const classId = '01p000000000001AAA';
    mockToolingQuery
      .mockRejectedValueOnce({
        _tag: 'SoqlError',
        message: "sObject type 'Package2Member' is not supported.",
        errorCode: 'INVALID_TYPE'
      })
      .mockResolvedValueOnce({
        records: [
          {
            Id: '0Hi000000000001AAA',
            SubscriberPackageId: '033xx000000001AAA',
            SubscriberPackage: { NamespacePrefix: null, Name: 'Trigger Actions Framework' }
          }
        ]
      })
      .mockResolvedValueOnce({ records: [{ Id: classId, ManageableState: 'installedEditable' }] });
    const classIdToNamespace = new Map<string, Option.Option<string>>([[classId, Option.none()]]);
    const result = await resolve([classId], classIdToNamespace);
    expect(result.size).toBe(1);
    const info = result.get(classId);
    expect(info?.packageName).toBe('Trigger Actions Framework');
    expect(Option.getOrNull(info!.containerOptions)).toBe('Unlocked');
    expect(mockToolingQuery).toHaveBeenCalledTimes(3);
    expect(mockToolingQuery.mock.calls[1][0]).toContain('InstalledSubscriberPackage');
    expect(mockToolingQuery.mock.calls[2][0]).toContain('ApexClass');
    expect(mockToolingQuery.mock.calls[2][0]).toContain('ManageableState');
  });

  it('only resolves no-namespace classes with installed ManageableState (null/empty/unmanaged/absent excluded)', async () => {
    const installedId = '01p000000000001AAA';
    const nullStateId = '01p000000000002AAA';
    const emptyStateId = '01p000000000003AAA';
    const unmanagedStateId = '01p000000000004AAA';
    const absentStateId = '01p000000000005AAA';
    mockToolingQuery
      .mockRejectedValueOnce({
        _tag: 'SoqlError',
        message: "sObject type 'Package2Member' is not supported.",
        errorCode: 'INVALID_TYPE'
      })
      .mockResolvedValueOnce({
        records: [
          {
            Id: '0Hi000000000001AAA',
            SubscriberPackageId: '033xx000000001AAA',
            SubscriberPackage: { NamespacePrefix: null, Name: 'Trigger Actions Framework' }
          }
        ]
      })
      .mockResolvedValueOnce({
        records: [
          { Id: installedId, ManageableState: 'installed' },
          { Id: nullStateId, ManageableState: null },
          { Id: emptyStateId, ManageableState: '' },
          { Id: unmanagedStateId, ManageableState: 'unmanaged' },
          { Id: absentStateId }
        ]
      });
    const classIdToNamespace = new Map<string, Option.Option<string>>([
      [installedId, Option.none()],
      [nullStateId, Option.none()],
      [emptyStateId, Option.none()],
      [unmanagedStateId, Option.none()],
      [absentStateId, Option.none()]
    ]);
    const result = await resolve(
      [installedId, nullStateId, emptyStateId, unmanagedStateId, absentStateId],
      classIdToNamespace
    );
    expect(result.size).toBe(1);
    expect(result.get(installedId)?.packageName).toBe('Trigger Actions Framework');
    expect(result.has(nullStateId)).toBe(false);
    expect(result.has(emptyStateId)).toBe(false);
    expect(result.has(unmanagedStateId)).toBe(false);
    expect(result.has(absentStateId)).toBe(false);
  });

  it('serves cached resolution and does not re-query once the org is marked unavailable', async () => {
    const classId = '01p000000000001AAA';
    mockToolingQuery
      .mockRejectedValueOnce({
        _tag: 'SoqlError',
        message: "sObject type 'Package2Member' is not supported.",
        errorCode: 'INVALID_TYPE'
      })
      .mockResolvedValueOnce({
        records: [
          {
            Id: '0Hi000000000001AAA',
            SubscriberPackageId: '033xx000000001AAA',
            SubscriberPackage: { NamespacePrefix: null, Name: 'Trigger Actions Framework' }
          }
        ]
      })
      .mockResolvedValueOnce({ records: [{ Id: classId, ManageableState: 'installedEditable' }] });
    const classIdToNamespace = new Map<string, Option.Option<string>>([[classId, Option.none()]]);
    const { first, second } = await runWith(svc =>
      Effect.gen(function* () {
        const firstResult = yield* svc.resolve([classId], classIdToNamespace);
        const secondResult = yield* svc.resolve([classId], classIdToNamespace);
        return { first: firstResult, second: secondResult };
      })
    );
    expect(first.get(classId)?.packageName).toBe('Trigger Actions Framework');
    expect(second.get(classId)?.packageName).toBe('Trigger Actions Framework');
    // Second call short-circuits on the unavailable-org cache: no additional queries.
    expect(mockToolingQuery).toHaveBeenCalledTimes(3);
  });
});
