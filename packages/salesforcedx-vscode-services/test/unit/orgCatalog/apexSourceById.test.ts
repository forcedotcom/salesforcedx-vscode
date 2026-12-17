/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { RegistryAccess } from '@salesforce/source-deploy-retrieve';
import {
  FsService,
  HashableUri,
  MetadataDescribeService,
  MetadataRegistryService,
  OrgId,
  OrgMetadataCatalogChangePubSub,
  ProjectService,
  QueryService
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { URI } from 'vscode-uri';
import { makeApexSourceById } from '../../../src/orgCatalog/apexSourceById.js';
import { OrgCatalogWorkspace } from '../../../src/orgCatalog/orgCatalogWorkspace.js';

const orgId = Schema.decodeUnknownSync(OrgId)('00D3t000001vIruEAE');
const otherOrg = Schema.decodeUnknownSync(OrgId)('00D3t000001vIrvEAE');
const component = { type: 'ApexClass', id: '01p000000000002' } as const;
const longComponent = { ...component, id: '01p000000000002AAA' };

const listMetadataCached = vi.fn<MetadataDescribeService['Service']['listMetadataCached']>();
const toolingResult = (namespace: string) =>
  Effect.succeed({ totalSize: 1, records: Stream.make({ Name: 'BrokerRouter', NamespacePrefix: namespace }) });
const query = vi.fn(() => toolingResult('demo'));
const findWorkspaceComponents = vi.fn<OrgCatalogWorkspace['Service']['findWorkspaceComponents']>();
const isFile = vi.fn<FsService['Service']['isFile']>();
const layer = Layer.mergeAll(
  Layer.effect(OrgMetadataCatalogChangePubSub, PubSub.unbounded()),
  Layer.mock(FsService, { HashableUri, isFile }),
  Layer.mock(MetadataDescribeService, { listMetadataCached }),
  Layer.mock(MetadataRegistryService, { getRegistryAccess: () => Effect.succeed(new RegistryAccess()) }),
  Layer.mock(ProjectService, {
    getProjectNamespace: () => Effect.succeed('demo'),
    projectConfigChanges: Stream.never
  }),
  Layer.succeed(QueryService, { query } as unknown as QueryService['Service']),
  Layer.mock(OrgCatalogWorkspace, { findWorkspaceComponents })
);

const workspaceResult = (workspaceUri?: URI) =>
  Effect.succeed([
    { reference: { xmlName: 'ApexClass', fullName: 'BrokerRouter' }, workspacePresenceAvailable: true, workspaceUri }
  ]);

const run = <A, E>(exercise: (resolve: Effect.Success<typeof makeApexSourceById>) => Effect.Effect<A, E>) =>
  makeApexSourceById.pipe(Effect.flatMap(exercise), Effect.scoped, Effect.provide(layer), Effect.runPromise);

beforeEach(() => {
  vi.resetAllMocks();
  listMetadataCached.mockReturnValue(Effect.succeed(Option.none()));
  isFile.mockReturnValue(Effect.succeed(true));
});

describe('OrgMetadataCatalog Apex source by ID', () => {
  it.each(['file', 'memfs'])('reuses a known %s file without querying or rescanning on repeat opens', async scheme => {
    const file = URI.from({ scheme, path: '/project/classes/BrokerRouter.cls' });
    listMetadataCached.mockReturnValue(
      Effect.succeed(Option.some([{ ...longComponent, fullName: 'demo__BrokerRouter', namespacePrefix: 'demo' }]))
    );
    findWorkspaceComponents.mockReturnValue(workspaceResult(file));

    await run(resolve =>
      Effect.gen(function* () {
        expect((yield* resolve(component, orgId))?.workspaceUri).toEqual(file);
        expect((yield* resolve(longComponent, orgId))?.workspaceUri).toEqual(file);
      })
    );

    expect(query).not.toHaveBeenCalled();
    expect(findWorkspaceComponents).toHaveBeenCalledExactlyOnceWith([
      { xmlName: 'ApexClass', fullName: 'BrokerRouter' }
    ]);
    expect(isFile).toHaveBeenCalledTimes(2);
  });

  it.each(['file', 'memfs'])('checks for replacement source when a cached %s file disappears', async scheme => {
    const original = URI.from({ scheme, path: '/project/classes/BrokerRouter.cls' });
    const moved = URI.from({ scheme, path: '/another-package/classes/BrokerRouter.cls' });
    findWorkspaceComponents.mockReturnValueOnce(workspaceResult(original)).mockReturnValue(workspaceResult(moved));
    isFile.mockReturnValueOnce(Effect.succeed(true)).mockReturnValueOnce(Effect.succeed(false));

    await run(resolve =>
      Effect.gen(function* () {
        expect((yield* resolve(component, orgId))?.workspaceUri).toEqual(original);
        expect((yield* resolve(component, orgId))?.workspaceUri).toEqual(moved);
        expect((yield* resolve(component, orgId))?.workspaceUri).toEqual(moved);
      })
    );

    expect(query).toHaveBeenCalledTimes(1);
    expect(findWorkspaceComponents).toHaveBeenCalledTimes(2);
  });

  it('shares the in-flight lookup across ID lengths and scopes the cache to the org and type', async () => {
    const file = URI.file('/project/classes/BrokerRouter.cls');
    findWorkspaceComponents.mockReturnValue(workspaceResult(file));
    query.mockImplementationOnce(() => toolingResult('managed').pipe(Effect.delay('10 millis')));

    await run(resolve =>
      Effect.gen(function* () {
        const [first, second] = yield* Effect.all([resolve(component, orgId), resolve(longComponent, orgId)], {
          concurrency: 'unbounded'
        });
        expect(first).toEqual(second);
        expect(first?.reference.fullName).toBe('managed__BrokerRouter');
        expect(query).toHaveBeenCalledExactlyOnceWith(
          {
            soql: "SELECT Name, NamespacePrefix FROM ApexClass WHERE Id = '01p000000000002' LIMIT 1",
            tooling: true,
            orgId
          },
          expect.anything()
        );
        yield* resolve(component, otherOrg);
        yield* resolve({ ...component, type: 'ApexTrigger' }, orgId);
        expect(query).toHaveBeenCalledTimes(3);
      })
    );
  });

  it.each([
    { state: 'missing', file: undefined },
    { state: 'present', file: URI.file('/project/classes/BrokerRouter.cls') }
  ])('blocks retrieval and local opens of an unnamespaced class in a namespaced project ($state)', async ({ file }) => {
    query.mockImplementationOnce(() => toolingResult(''));
    findWorkspaceComponents.mockReturnValue(workspaceResult(file));

    const resolution = await run(resolve => resolve(component, orgId));

    expect(resolution?.orgUri.path).toContain('/ApexClass/BrokerRouter.cls');
    expect(resolution?.workspaceUri).toBeUndefined();
    expect(resolution?.workspacePresenceAvailable).toBe(false);
  });

  it('reuses a file added after the first resolution without querying again', async () => {
    const file = URI.parse('memfs:/project/classes/BrokerRouter.cls');
    findWorkspaceComponents.mockReturnValueOnce(workspaceResult()).mockReturnValue(workspaceResult(file));

    await run(resolve =>
      Effect.gen(function* () {
        const missing = yield* resolve(component, orgId);
        expect(missing?.orgUri.path).toContain('/ApexClass/demo__BrokerRouter.cls');
        expect(missing?.workspaceUri).toBeUndefined();
        expect((yield* resolve(component, orgId))?.workspaceUri).toEqual(file);
        expect((yield* resolve(component, orgId))?.workspaceUri).toEqual(file);
      })
    );

    expect(query).toHaveBeenCalledTimes(1);
    expect(findWorkspaceComponents).toHaveBeenCalledTimes(2);
  });
});
