/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { OrgId, ProjectService, type DescribeSObjectResult } from '@salesforce/vscode-services/v2';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Schema from 'effect/Schema';
import * as TestClock from 'effect/testing/TestClock';
import { URI } from 'vscode-uri';
import { OrgMetadataCatalogChangePubSubLayer } from '../../../src/core/metadataChangeNotificationService.js';
import { MetadataRegistryServiceLayer } from '../../../src/core/metadataRegistryService.js';
import { TransmogrifierServiceLayer } from '../../../src/core/transmogrifierService.js';
import { OrgCatalogState, OrgCatalogStateLayer } from '../../../src/orgCatalog/orgCatalogState.js';
import {
  OrgMetadataCatalogRecorder,
  OrgMetadataCatalogRecorderLayer
} from '../../../src/orgCatalog/orgMetadataCatalogRecorder.js';
import { OrgMetadataCatalogStore } from '../../../src/orgCatalog/orgMetadataCatalogStore.js';
import { WorkspaceServiceLayer } from '../../../src/vscode/workspaceService.js';

const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const snapshotUri = URI.parse('memfs:/metadata-catalog/catalog.json');
const save = vi.fn<OrgMetadataCatalogStore['Service']['save']>(() => Effect.succeed(snapshotUri));
const graph = OrgMetadataCatalogRecorderLayer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      OrgCatalogStateLayer.pipe(
        Layer.provide(
          Layer.succeed(OrgMetadataCatalogStore, {
            load: () => Effect.sync(() => undefined),
            save,
            getSnapshotUri: () => Effect.succeed(snapshotUri)
          })
        ),
        Layer.provide(Layer.mock(ProjectService, { isSalesforceProject: () => Effect.succeed(true) }))
      ),
      MetadataRegistryServiceLayer.pipe(Layer.provide(WorkspaceServiceLayer)),
      TransmogrifierServiceLayer,
      OrgMetadataCatalogChangePubSubLayer
    )
  ),
  Layer.provideMerge(TestClock.layer())
);

beforeEach(() => save.mockClear());

it.each([false, true])(
  'normalizes metadata types and persists only meaningful changes (undefined: %s)',
  async explicitUndefined => {
    const runtime = ManagedRuntime.make(graph);
    const types = [
      { xmlName: 'Report', directoryName: 'reports', childXmlNames: ['Zed', 'Alpha'] },
      { xmlName: 'ApexClass', directoryName: 'classes', suffix: 'cls', metaFile: true }
    ];
    try {
      const recorder = await runtime.runPromise(OrgMetadataCatalogRecorder);
      const state = await runtime.runPromise(OrgCatalogState);
      await runtime.runPromise(recorder.recordMetadataTypes(orgId, types));
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(1);
      const stored = (await runtime.runPromise(state.getMetadataTypes(orgId)))!;
      expect(stored.map(type => type.xmlName)).toEqual(['ApexClass', 'Report']);
      expect(stored[1]).toMatchObject({ inFolder: false, metaFile: false, childXmlNames: ['Alpha', 'Zed'] });

      const reorderedKeys = stored.map(({ xmlName, ...rest }) => ({
        ...rest,
        xmlName,
        observedAt: '2026-10-01T00:00:00.000Z',
        ...(explicitUndefined ? { folderContentType: undefined } : {})
      }));
      await runtime.runPromise(state.setMetadataTypes(orgId, reorderedKeys));
      await runtime.runPromise(TestClock.adjust(Duration.seconds(1)));
      await runtime.runPromise(
        recorder.recordMetadataTypes(
          orgId,
          types.toReversed().map(type => ({
            ...type,
            childXmlNames: type.childXmlNames?.toReversed(),
            ...(!explicitUndefined ? { folderContentType: undefined } : {})
          }))
        )
      );
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(1);
      expect(await runtime.runPromise(state.getMetadataTypes(orgId))).toBe(reorderedKeys);

      const changed = types.map(type => ({ ...type, directoryName: 'changed' }));
      await runtime.runPromise(recorder.recordMetadataTypes(orgId, changed));
      await runtime.runPromise(state.flushOrg(orgId));
      await runtime.runPromise(recorder.recordMetadataTypes(orgId, structuredClone(changed)));
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(2);
      expect(save.mock.lastCall?.[0].metadataTypes[0]).toMatchObject({ directoryName: 'changed' });
    } finally {
      await runtime.dispose();
    }
  }
);

it.each([false, true])(
  'normalizes listings, ignores provenance, and persists component changes (undefined: %s)',
  async explicitUndefined => {
    const runtime = ManagedRuntime.make(graph);
    const components = [
      { fullName: 'Zed', fileName: 'classes/Zed.cls' },
      { fullName: 'Alpha', fileName: 'classes/Alpha.cls' }
    ];
    try {
      const recorder = await runtime.runPromise(OrgMetadataCatalogRecorder);
      const state = await runtime.runPromise(OrgCatalogState);
      await runtime.runPromise(recorder.recordMetadataListing(orgId, 'ApexClass', undefined, components));
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(1);
      const stored = (await runtime.runPromise(state.getMetadataListing(orgId, 'ApexClass')))!;
      expect(stored.components.map(component => component.fullName)).toEqual(['Alpha', 'Zed']);
      const reorderedKeys = {
        ...stored,
        observedAt: '2026-10-01T00:00:00.000Z',
        components: stored.components.map(({ fullName, ...rest }) => ({
          ...rest,
          fullName,
          ...(explicitUndefined ? { namespacePrefix: undefined } : {})
        }))
      };
      await runtime.runPromise(state.setMetadataListing(orgId, reorderedKeys));
      await runtime.runPromise(TestClock.adjust(Duration.seconds(1)));
      await runtime.runPromise(
        recorder.recordMetadataListing(
          orgId,
          'ApexClass',
          undefined,
          components.toReversed().map(component => ({
            ...component,
            provenance: 'tooling-api',
            ...(!explicitUndefined ? { namespacePrefix: undefined } : {})
          }))
        )
      );
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(1);
      expect(await runtime.runPromise(state.getMetadataListing(orgId, 'ApexClass'))).toBe(reorderedKeys);

      const changed = components.map(component => ({ ...component, lastModifiedDate: '2026-11-01T00:00:00.000Z' }));
      await runtime.runPromise(recorder.recordMetadataListing(orgId, 'ApexClass', undefined, changed));
      await runtime.runPromise(state.flushOrg(orgId));
      await runtime.runPromise(recorder.recordMetadataListing(orgId, 'ApexClass', undefined, structuredClone(changed)));
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(2);
      expect(save.mock.lastCall?.[0].metadataListings[0].components[0]).toMatchObject({
        lastModifiedDate: '2026-11-01T00:00:00.000Z'
      });
    } finally {
      await runtime.dispose();
    }
  }
);

it('normalizes SObject lists and excludes observation timestamps and provenance from persistence decisions', async () => {
  const runtime = ManagedRuntime.make(graph);
  const sobjects = ['Contact', 'Account'].map(name => ({ name, custom: false, queryable: true }));
  try {
    const recorder = await runtime.runPromise(OrgMetadataCatalogRecorder);
    const state = await runtime.runPromise(OrgCatalogState);
    await runtime.runPromise(recorder.recordSObjectList(orgId, sobjects));
    await runtime.runPromise(state.flushOrg(orgId));
    expect(save).toHaveBeenCalledTimes(1);
    const stored = (await runtime.runPromise(state.getSObjectList(orgId)))!;
    expect(stored.map(sobject => sobject.name)).toEqual(['Account', 'Contact']);
    const previous = stored.map(({ name, ...rest }) => ({
      ...rest,
      name,
      observedAt: '2026-10-01T00:00:00.000Z',
      remoteLastModifiedDate: '2026-10-01T00:00:00.000Z',
      provenance: 'tooling-api' as const
    }));
    await runtime.runPromise(state.setSObjectList(orgId, previous));
    await runtime.runPromise(TestClock.adjust(Duration.seconds(1)));
    await runtime.runPromise(recorder.recordSObjectList(orgId, sobjects.toReversed()));
    await runtime.runPromise(state.flushOrg(orgId));
    expect(save).toHaveBeenCalledTimes(1);
    expect(await runtime.runPromise(state.getSObjectList(orgId))).toBe(previous);

    const changed = sobjects.map(sobject => ({ ...sobject, queryable: false }));
    await runtime.runPromise(recorder.recordSObjectList(orgId, changed));
    await runtime.runPromise(state.flushOrg(orgId));
    await runtime.runPromise(recorder.recordSObjectList(orgId, structuredClone(changed)));
    await runtime.runPromise(state.flushOrg(orgId));
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.lastCall?.[0].sobjects.list?.[0]).toMatchObject({ queryable: false, provenance: 'rest-api' });
  } finally {
    await runtime.dispose();
  }
});

it.each([false, true])(
  'compares nested SObject descriptions without key-order or undefined changes (stored undefined: %s)',
  async explicitUndefined => {
    const runtime = ManagedRuntime.make(graph);
    // REST fixtures omit SDK fields discarded by the transmogrifier.
    const raw = {
      name: 'Account',
      label: 'Account',
      custom: false,
      queryable: true,
      fields: [
        {
          name: 'Name',
          label: 'Name',
          type: 'string',
          custom: false,
          aggregatable: true,
          filterable: true,
          groupable: true,
          nillable: false,
          sortable: true,
          defaultValue: { enabled: true, ...(!explicitUndefined ? { unused: undefined } : {}) },
          picklistValues: [{ value: 'A', label: 'Alpha', active: true }]
        }
      ],
      childRelationships: [{ childSObject: 'Contact', field: 'AccountId', relationshipName: 'Contacts' }]
    } as unknown as DescribeSObjectResult;
    try {
      const recorder = await runtime.runPromise(OrgMetadataCatalogRecorder);
      const state = await runtime.runPromise(OrgCatalogState);
      await runtime.runPromise(recorder.recordSObjectDescription(orgId, raw));
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(1);
      const { name, ...rest } = (await runtime.runPromise(state.getSObjectDescription(orgId, raw.name)))!;
      const previous = {
        ...rest,
        fields: rest.fields.map(({ name: fieldName, ...field }) => ({
          ...field,
          name: fieldName,
          defaultValue: { ...(explicitUndefined ? { unused: undefined } : {}), enabled: true },
          picklistValues: field.picklistValues.map(({ value, ...picklist }) => ({ ...picklist, value }))
        })),
        childRelationships: rest.childRelationships.map(({ childSObject, ...child }) => ({ ...child, childSObject })),
        name,
        observedAt: '2026-10-01T00:00:00.000Z',
        remoteLastModifiedDate: '2026-10-01T00:00:00.000Z',
        provenance: 'tooling-api' as const
      };
      await runtime.runPromise(state.setSObjectDescription(orgId, previous));
      await runtime.runPromise(TestClock.adjust(Duration.seconds(1)));
      await runtime.runPromise(recorder.recordSObjectDescription(orgId, raw));
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(1);
      expect(await runtime.runPromise(state.getSObjectDescription(orgId, raw.name))).toBe(previous);

      const changed = { ...raw, fields: raw.fields.map(field => ({ ...field, label: 'Updated' })) };
      await runtime.runPromise(recorder.recordSObjectDescription(orgId, changed));
      await runtime.runPromise(state.flushOrg(orgId));
      await runtime.runPromise(recorder.recordSObjectDescription(orgId, structuredClone(changed)));
      await runtime.runPromise(state.flushOrg(orgId));
      expect(save).toHaveBeenCalledTimes(2);
      expect(save.mock.lastCall?.[0].sobjects.descriptions[0].fields[0]).toMatchObject({ label: 'Updated' });
    } finally {
      await runtime.dispose();
    }
  }
);
