/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { OrgId, type DescribeSObjectResult } from '@salesforce/vscode-services/v2';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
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
const storeLayer = Layer.sync(OrgMetadataCatalogStore, () => ({
  load: () => Effect.sync(() => undefined),
  save: vi.fn<OrgMetadataCatalogStore['Service']['save']>(() => Effect.succeed(snapshotUri)),
  getSnapshotUri: () => Effect.succeed(snapshotUri)
}));
const graph = OrgMetadataCatalogRecorderLayer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      OrgCatalogStateLayer.pipe(Layer.provideMerge(storeLayer)),
      MetadataRegistryServiceLayer.pipe(Layer.provide(WorkspaceServiceLayer)),
      TransmogrifierServiceLayer,
      OrgMetadataCatalogChangePubSubLayer
    )
  )
);

it.layer(graph, { buildPerTest: true })(effectTest => {
  effectTest.effect.each([false, true])(
    'normalizes metadata types and persists only meaningful changes (undefined: %s)',
    (explicitUndefined, { expect }) =>
      Effect.gen(function* () {
        const types = [
          { xmlName: 'Report', directoryName: 'reports', childXmlNames: ['Zed', 'Alpha'] },
          { xmlName: 'ApexClass', directoryName: 'classes', suffix: 'cls', metaFile: true }
        ];
        const recorder = yield* OrgMetadataCatalogRecorder;
        const state = yield* OrgCatalogState;
        const save = vi.mocked((yield* OrgMetadataCatalogStore).save);
        yield* recorder.recordMetadataTypes(orgId, types);
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(1);
        const stored = (yield* state.getMetadataTypes(orgId))!;
        expect(stored.map(type => type.xmlName)).toEqual(['ApexClass', 'Report']);
        expect(stored[1]).toMatchObject({ inFolder: false, metaFile: false, childXmlNames: ['Alpha', 'Zed'] });

        const reorderedKeys = stored.map(({ xmlName, ...rest }) => ({
          ...rest,
          xmlName,
          observedAt: '2026-10-01T00:00:00.000Z',
          ...(explicitUndefined ? { folderContentType: undefined } : {})
        }));
        yield* state.setMetadataTypes(orgId, reorderedKeys);
        yield* TestClock.adjust(Duration.seconds(1));
        yield* recorder.recordMetadataTypes(
          orgId,
          types.toReversed().map(type => ({
            ...type,
            childXmlNames: type.childXmlNames?.toReversed(),
            ...(!explicitUndefined ? { folderContentType: undefined } : {})
          }))
        );
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(1);
        expect(yield* state.getMetadataTypes(orgId)).toBe(reorderedKeys);

        const changed = types.map(type => ({ ...type, directoryName: 'changed' }));
        yield* recorder.recordMetadataTypes(orgId, changed);
        yield* state.flushOrg(orgId);
        yield* recorder.recordMetadataTypes(orgId, structuredClone(changed));
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(2);
        expect(save.mock.lastCall?.[0].metadataTypes[0]).toMatchObject({ directoryName: 'changed' });
      })
  );

  effectTest.effect.each([false, true])(
    'normalizes listings, ignores provenance, and persists component changes (undefined: %s)',
    (explicitUndefined, { expect }) =>
      Effect.gen(function* () {
        const components = [
          { fullName: 'Zed', fileName: 'classes/Zed.cls' },
          { fullName: 'Alpha', fileName: 'classes/Alpha.cls' }
        ];
        const recorder = yield* OrgMetadataCatalogRecorder;
        const state = yield* OrgCatalogState;
        const save = vi.mocked((yield* OrgMetadataCatalogStore).save);
        yield* recorder.recordMetadataListing(orgId, 'ApexClass', undefined, components);
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(1);
        const stored = (yield* state.getMetadataListing(orgId, 'ApexClass'))!;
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
        yield* state.setMetadataListing(orgId, reorderedKeys);
        yield* TestClock.adjust(Duration.seconds(1));
        yield* recorder.recordMetadataListing(
          orgId,
          'ApexClass',
          undefined,
          components.toReversed().map(component => ({
            ...component,
            provenance: 'tooling-api',
            ...(!explicitUndefined ? { namespacePrefix: undefined } : {})
          }))
        );
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(1);
        expect(yield* state.getMetadataListing(orgId, 'ApexClass')).toBe(reorderedKeys);

        const changed = components.map(component => ({ ...component, lastModifiedDate: '2026-11-01T00:00:00.000Z' }));
        yield* recorder.recordMetadataListing(orgId, 'ApexClass', undefined, changed);
        yield* state.flushOrg(orgId);
        yield* recorder.recordMetadataListing(orgId, 'ApexClass', undefined, structuredClone(changed));
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(2);
        expect(save.mock.lastCall?.[0].metadataListings[0].components[0]).toMatchObject({
          lastModifiedDate: '2026-11-01T00:00:00.000Z'
        });
      })
  );

  effectTest.effect(
    'normalizes SObject lists and excludes observation timestamps and provenance from persistence decisions',
    ({ expect }) =>
      Effect.gen(function* () {
        const sobjects = ['Contact', 'Account'].map(name => ({ name, custom: false, queryable: true }));
        const recorder = yield* OrgMetadataCatalogRecorder;
        const state = yield* OrgCatalogState;
        const save = vi.mocked((yield* OrgMetadataCatalogStore).save);
        yield* recorder.recordSObjectList(orgId, sobjects);
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(1);
        const stored = (yield* state.getSObjectList(orgId))!;
        expect(stored.map(sobject => sobject.name)).toEqual(['Account', 'Contact']);
        const previous = stored.map(({ name, ...rest }) => ({
          ...rest,
          name,
          observedAt: '2026-10-01T00:00:00.000Z',
          remoteLastModifiedDate: '2026-10-01T00:00:00.000Z',
          provenance: 'tooling-api' as const
        }));
        yield* state.setSObjectList(orgId, previous);
        yield* TestClock.adjust(Duration.seconds(1));
        yield* recorder.recordSObjectList(orgId, sobjects.toReversed());
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(1);
        expect(yield* state.getSObjectList(orgId)).toBe(previous);

        const changed = sobjects.map(sobject => ({ ...sobject, queryable: false }));
        yield* recorder.recordSObjectList(orgId, changed);
        yield* state.flushOrg(orgId);
        yield* recorder.recordSObjectList(orgId, structuredClone(changed));
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(2);
        expect(save.mock.lastCall?.[0].sobjects.list?.[0]).toMatchObject({ queryable: false, provenance: 'rest-api' });
      })
  );

  effectTest.effect.each([false, true])(
    'compares nested SObject descriptions without key-order or undefined changes (stored undefined: %s)',
    (explicitUndefined, { expect }) =>
      Effect.gen(function* () {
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
        const recorder = yield* OrgMetadataCatalogRecorder;
        const state = yield* OrgCatalogState;
        const save = vi.mocked((yield* OrgMetadataCatalogStore).save);
        yield* recorder.recordSObjectDescription(orgId, raw);
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(1);
        const { name, ...rest } = (yield* state.getSObjectDescription(orgId, raw.name))!;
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
        yield* state.setSObjectDescription(orgId, previous);
        yield* TestClock.adjust(Duration.seconds(1));
        yield* recorder.recordSObjectDescription(orgId, raw);
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(1);
        expect(yield* state.getSObjectDescription(orgId, raw.name)).toBe(previous);

        const changed = { ...raw, fields: raw.fields.map(field => ({ ...field, label: 'Updated' })) };
        yield* recorder.recordSObjectDescription(orgId, changed);
        yield* state.flushOrg(orgId);
        yield* recorder.recordSObjectDescription(orgId, structuredClone(changed));
        yield* state.flushOrg(orgId);
        expect(save).toHaveBeenCalledTimes(2);
        expect(save.mock.lastCall?.[0].sobjects.descriptions[0].fields[0]).toMatchObject({ label: 'Updated' });
      })
  );
});
