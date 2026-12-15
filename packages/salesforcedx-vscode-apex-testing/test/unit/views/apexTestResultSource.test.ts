/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  FsService,
  MetadataRetrieveService,
  OrgId,
  OrgMetadataCatalog,
  ProjectService,
  QueryService,
  SourceTrackingConflictError,
  TargetOrgRef,
  type DefaultOrgInfo,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { URI } from 'vscode-uri';
import { openApexTestResultSource } from '../../../src/views/apexTestResultSource';
import type { ResultSource } from '../../../src/views/apexTestResultsModel';

const orgId = Schema.decodeUnknownSync(OrgId)('00D3t000001vIruEAE');
const file = URI.parse('memfs:/force-app/main/default/classes/BrokerRouter.cls');
const reference = { type: 'ApexClass', fullName: 'BrokerRouter' } as const;
const source = { kind: 'test', reference } as const;
const resolveComponents = vi.fn();
const find = vi.fn();
const query = vi.fn();
const retrieve = vi.fn<() => Effect.Effect<void, SourceTrackingConflictError>>(() => Effect.void);
const showTextDocument = vi.fn(() => Effect.void);
const api = {
  v2: {
    services: { FsService, MetadataRetrieveService, OrgMetadataCatalog, ProjectService, QueryService, TargetOrgRef }
  }
} as SalesforceVSCodeServicesApiV2;
const layer = Layer.mergeAll(
  Layer.succeed(ExtensionProviderService, {
    getServicesApi: Effect.succeed(api)
  } as ExtensionProviderService['Service']),
  Layer.effect(TargetOrgRef, SubscriptionRef.make<DefaultOrgInfo>({ orgId })),
  Layer.succeed(OrgMetadataCatalog, { resolveComponents, find } as unknown as OrgMetadataCatalog['Service']),
  Layer.succeed(QueryService, { query } as unknown as QueryService['Service']),
  Layer.succeed(ProjectService, {
    getProjectNamespace: () => Effect.succeed(null)
  } as unknown as ProjectService['Service']),
  Layer.succeed(MetadataRetrieveService, { retrieve } as unknown as MetadataRetrieveService['Service']),
  Layer.succeed(FsService, { showTextDocument } as unknown as FsService['Service'])
);

const open = (target: ResultSource, targetOrg = orgId) =>
  openApexTestResultSource(target, targetOrg).pipe(Effect.provide(layer), Effect.runPromise);

beforeEach(() => {
  vi.clearAllMocks();
  resolveComponents.mockReturnValue(Effect.succeed([{ workspaceUri: file, workspacePresenceAvailable: true }]));
});

describe('Apex test result source navigation', () => {
  it('opens workspace source without retrieving it', async () => {
    await open(source);
    expect(retrieve).not.toHaveBeenCalled();
    expect(showTextDocument).toHaveBeenCalledWith(file, expect.objectContaining({ preview: false }));
  });

  it('retrieves missing source by coverage ID and opens the first uncovered line in the workspace copy', async () => {
    query.mockReturnValue(Effect.succeed({ records: Stream.make({ Name: 'BrokerRouter', NamespacePrefix: 'demo' }) }));
    resolveComponents.mockReturnValueOnce(Effect.succeed([{ workspacePresenceAvailable: true }]));

    await open({ kind: 'coverage', type: 'ApexClass', id: '01p000000000002', position: { line: 8, column: 0 } });

    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ soql: expect.stringContaining("WHERE Id = '01p000000000002'"), tooling: true, orgId }),
      expect.anything()
    );
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(
      [{ type: 'ApexClass', fullName: 'demo__BrokerRouter' }],
      expect.objectContaining({ expectedOrgId: orgId })
    );
    expect(showTextDocument).toHaveBeenCalledWith(
      file,
      expect.objectContaining({ selection: expect.objectContaining({ start: { line: 8, character: 0 } }) })
    );
  });

  it('selects the failure line in the resolved source', async () => {
    find.mockReturnValue(Effect.succeed([{ _tag: 'component', reference }]));
    await open({ kind: 'failure', references: [reference], position: { line: 15, column: 2 } });
    expect(showTextDocument).toHaveBeenCalledWith(
      file,
      expect.objectContaining({ selection: expect.objectContaining({ start: { line: 15, character: 2 } }) })
    );
  });

  it('does not retrieve if workspace presence could not be checked', async () => {
    resolveComponents.mockReturnValueOnce(Effect.succeed([{ workspacePresenceAvailable: false }]));
    await expect(open(source)).rejects.toThrow(/check the workspace/u);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('explains a source conflict without attempting to open the editor', async () => {
    resolveComponents.mockReturnValueOnce(Effect.succeed([{ workspacePresenceAvailable: true }]));
    retrieve.mockReturnValueOnce(
      Effect.fail(new SourceTrackingConflictError({ conflicts: ['ApexClass:BrokerRouter'] }))
    );
    await expect(open(source)).rejects.toThrow(/Resolve the source conflict/u);
    expect(showTextDocument).not.toHaveBeenCalled();
  });
});
