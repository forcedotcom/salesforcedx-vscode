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
  SourceTrackingConflictError,
  TargetOrgRef,
  type DefaultOrgInfo,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { URI } from 'vscode-uri';
import { openApexTestResultSource, type MissingApexSourceAction } from '../../../src/views/apexTestResultSource';
import type { ResultSource } from '../../../src/views/apexTestResultsModel';

const orgId = Schema.decodeUnknownSync(OrgId)('00D3t000001vIruEAE');
const file = URI.parse('memfs:/force-app/main/default/classes/BrokerRouter.cls');
const reference = { type: 'ApexClass', fullName: 'BrokerRouter' } as const;
const source = { kind: 'test', reference } as const;
const resolveComponents = vi.fn();
const find = vi.fn();
const resolveApexComponentById = vi.fn();
const getProjectNamespace = vi.fn(() => Effect.succeed<string | null>(null));
const retrieve = vi.fn<() => Effect.Effect<void, SourceTrackingConflictError>>(() => Effect.void);
const showTextDocument = vi.fn(() => Effect.void);
const api = {
  v2: {
    services: { FsService, MetadataRetrieveService, OrgMetadataCatalog, ProjectService, TargetOrgRef }
  }
} as SalesforceVSCodeServicesApiV2;
const layer = Layer.mergeAll(
  Layer.succeed(ExtensionProviderService, {
    getServicesApi: Effect.succeed(api)
  } as ExtensionProviderService['Service']),
  Layer.effect(TargetOrgRef, SubscriptionRef.make<DefaultOrgInfo>({ orgId })),
  Layer.succeed(OrgMetadataCatalog, {
    resolveComponents,
    resolveApexComponentById,
    find
  } as unknown as OrgMetadataCatalog['Service']),
  Layer.succeed(ProjectService, { getProjectNamespace } as unknown as ProjectService['Service']),
  Layer.succeed(MetadataRetrieveService, { retrieve } as unknown as MetadataRetrieveService['Service']),
  Layer.succeed(FsService, { showTextDocument } as unknown as FsService['Service'])
);

const open = (target: ResultSource, missingSource: MissingApexSourceAction) =>
  openApexTestResultSource(target, orgId, missingSource).pipe(Effect.provide(layer), Effect.runPromise);

beforeEach(() => {
  vi.clearAllMocks();
  resolveComponents.mockReturnValue(
    Effect.succeed([{ reference, workspaceUri: file, workspacePresenceAvailable: true }])
  );
});

describe('Apex test result source navigation', () => {
  it.each(['preview', 'retrieve'] as const)(
    'opens workspace source directly when missing-source action is %s',
    async missingSource => {
      await open(source, missingSource);
      expect(retrieve).not.toHaveBeenCalled();
      expect(showTextDocument).toHaveBeenCalledWith(file, expect.objectContaining({ preview: false }));
    }
  );

  it('opens missing source as a read-only org document without retrieving into the workspace', async () => {
    const namespacedReference = { ...reference, fullName: 'demo__BrokerRouter' };
    const orgUri = URI.parse(`sf-org-metadata:/orgs/${orgId}/ApexClass/demo__BrokerRouter.cls`);
    getProjectNamespace.mockReturnValueOnce(Effect.succeed('demo'));
    find.mockReturnValue(Effect.succeed([{ _tag: 'component', reference: namespacedReference }]));
    resolveComponents.mockReturnValueOnce(
      Effect.succeed([{ workspacePresenceAvailable: true }, { orgUri, workspacePresenceAvailable: true }])
    );

    await open({ kind: 'failure', references: [namespacedReference], position: { line: 15, column: 2 } }, 'preview');

    expect(resolveComponents).toHaveBeenCalledExactlyOnceWith([reference, namespacedReference]);
    expect(retrieve).not.toHaveBeenCalled();
    expect(showTextDocument).toHaveBeenCalledExactlyOnceWith(
      orgUri,
      expect.objectContaining({ selection: expect.objectContaining({ start: { line: 15, character: 2 } }) })
    );
  });

  it('opens missing coverage source as a read-only org document on desktop', async () => {
    const orgUri = URI.parse(`sf-org-metadata:/orgs/${orgId}/ApexClass/demo__BrokerRouter.cls`);
    resolveApexComponentById.mockReturnValueOnce(
      Effect.succeed({ reference, orgUri, workspacePresenceAvailable: true })
    );

    await open({ kind: 'coverage', type: 'ApexClass', id: '01p000000000002' }, 'preview');

    expect(resolveApexComponentById).toHaveBeenCalledExactlyOnceWith(
      { type: 'ApexClass', id: '01p000000000002' },
      orgId
    );
    expect(retrieve).not.toHaveBeenCalled();
    expect(showTextDocument).toHaveBeenCalledExactlyOnceWith(orgUri, expect.objectContaining({ preview: false }));
  });

  it('retrieves missing source by coverage ID and opens the first uncovered line in the workspace copy', async () => {
    const covered = { ...reference, fullName: 'demo__BrokerRouter' };
    resolveApexComponentById
      .mockReturnValueOnce(Effect.succeed({ reference: covered, workspacePresenceAvailable: true }))
      .mockReturnValueOnce(
        Effect.succeed({ reference: covered, workspaceUri: file, workspacePresenceAvailable: true })
      );

    await open(
      { kind: 'coverage', type: 'ApexClass', id: '01p000000000002', position: { line: 8, column: 0 } },
      'retrieve'
    );

    expect(resolveApexComponentById).toHaveBeenCalledTimes(2);
    expect(resolveApexComponentById).toHaveBeenLastCalledWith({ type: 'ApexClass', id: '01p000000000002' }, orgId);
    expect(resolveComponents).not.toHaveBeenCalled();
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(
      [{ type: 'ApexClass', fullName: 'demo__BrokerRouter' }],
      expect.objectContaining({ expectedOrgId: orgId })
    );
    expect(showTextDocument).toHaveBeenCalledWith(
      file,
      expect.objectContaining({ selection: expect.objectContaining({ start: { line: 8, character: 0 } }) })
    );
  });

  it('reuses the workspace reference after retrieving a missing failure source', async () => {
    const namespacedReference = { ...reference, fullName: 'demo__BrokerRouter' };
    getProjectNamespace.mockReturnValueOnce(Effect.succeed('demo'));
    find.mockReturnValue(Effect.succeed([{ _tag: 'component', reference: namespacedReference }]));
    resolveComponents.mockReturnValueOnce(Effect.succeed([{ reference, workspacePresenceAvailable: true }]));

    await open({ kind: 'failure', references: [namespacedReference], position: { line: 15, column: 2 } }, 'retrieve');

    expect(find).toHaveBeenCalledTimes(1);
    expect(getProjectNamespace).toHaveBeenCalledTimes(1);
    expect(resolveComponents).toHaveBeenCalledTimes(2);
    expect(resolveComponents).toHaveBeenLastCalledWith([reference]);
    expect(retrieve).toHaveBeenCalledExactlyOnceWith([reference], expect.objectContaining({ expectedOrgId: orgId }));
    expect(showTextDocument).toHaveBeenCalledWith(file, expect.anything());
  });

  it('selects the failure line in the resolved source', async () => {
    find.mockReturnValue(Effect.succeed([{ _tag: 'component', reference }]));
    await open({ kind: 'failure', references: [reference], position: { line: 15, column: 2 } }, 'preview');
    expect(showTextDocument).toHaveBeenCalledWith(
      file,
      expect.objectContaining({ selection: expect.objectContaining({ start: { line: 15, character: 2 } }) })
    );
  });

  it('does not retrieve if workspace presence could not be checked', async () => {
    resolveComponents.mockReturnValueOnce(Effect.succeed([{ workspacePresenceAvailable: false }]));
    await expect(open(source, 'retrieve')).rejects.toThrow(/check the workspace/u);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('explains a source conflict without attempting to open the editor', async () => {
    resolveComponents.mockReturnValueOnce(Effect.succeed([{ workspacePresenceAvailable: true }]));
    retrieve.mockReturnValueOnce(
      Effect.fail(new SourceTrackingConflictError({ conflicts: ['ApexClass:BrokerRouter'] }))
    );
    await expect(open(source, 'retrieve')).rejects.toThrow(/Resolve the source conflict/u);
    expect(showTextDocument).not.toHaveBeenCalled();
  });
});
