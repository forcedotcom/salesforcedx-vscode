/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import * as Encoding from 'effect/Encoding';
import * as Schema from 'effect/Schema';
import { URI, Utils } from 'vscode-uri';
import { SObjectSchema } from '../core/schemas/sObject';
import { FsService } from '../vscode/fsService';
import { isUriEqualOrWithin, uriPathIncludesSegments } from '../vscode/uriContainment';
import { WorkspaceService } from '../vscode/workspaceService';
import {
  OrgMetadataCatalogProvenanceSchema,
  OrgMetadataCatalogRemoteProvenanceSchema
} from './orgMetadataCatalogTypes';

const CATALOG_DIRECTORY = 'metadata-catalog';
const CATALOG_FILE = 'catalog.json';
const CATALOG_VERSION = 2;

class OrgMetadataCatalogSnapshotOrgMismatchError extends Schema.TaggedError<OrgMetadataCatalogSnapshotOrgMismatchError>()(
  'OrgMetadataCatalogSnapshotOrgMismatchError',
  { message: Schema.String }
) {}

export const isOrgMetadataCatalogUri = (workspaceUri: URI, uri: URI): boolean => {
  const root = Utils.joinPath(workspaceUri, '.sf', 'orgs');
  return isUriEqualOrWithin(root, uri) && uriPathIncludesSegments(uri, [CATALOG_DIRECTORY]);
};

const PersistedListedComponentSchema = Schema.Struct({
  fullName: Schema.String,
  provenance: Schema.optional(OrgMetadataCatalogRemoteProvenanceSchema),
  namespacePrefix: Schema.optional(Schema.String),
  manageableState: Schema.optional(Schema.String),
  fileName: Schema.optional(Schema.String),
  lastModifiedByName: Schema.optional(Schema.String),
  lastModifiedDate: Schema.optional(Schema.String)
});

const PersistedTypeInventorySchema = Schema.Struct({
  xmlName: Schema.String,
  observedAt: Schema.String,
  complete: Schema.optional(Schema.Boolean),
  components: Schema.Array(PersistedListedComponentSchema),
  folders: Schema.Array(PersistedListedComponentSchema)
});
export type PersistedTypeInventory = typeof PersistedTypeInventorySchema.Type;

const PersistedSObjectSummarySchema = Schema.Struct({
  orgId: Schema.String,
  observedAt: Schema.String,
  provenance: OrgMetadataCatalogProvenanceSchema,
  remoteLastModifiedDate: Schema.optional(Schema.String),
  name: Schema.String,
  custom: Schema.Boolean,
  queryable: Schema.Boolean
});
const PersistedSObjectDescriptionSchema = Schema.Struct({
  ...SObjectSchema.fields,
  orgId: Schema.String,
  observedAt: Schema.String,
  provenance: OrgMetadataCatalogProvenanceSchema,
  remoteLastModifiedDate: Schema.optional(Schema.String)
});
const PersistedTrackingObservationSchema = Schema.Struct({
  xmlName: Schema.String,
  fullName: Schema.String,
  signature: Schema.String
});
const PersistedMetadataTypeObservationSchema = Schema.Struct({
  xmlName: Schema.String,
  directoryName: Schema.String,
  suffix: Schema.optional(Schema.String),
  folderContentType: Schema.optional(Schema.String),
  inFolder: Schema.Boolean,
  metaFile: Schema.Boolean,
  childXmlNames: Schema.Array(Schema.String),
  observedAt: Schema.String
});
const PersistedMetadataListingObservationSchema = Schema.Struct({
  xmlName: Schema.String,
  folder: Schema.optional(Schema.String),
  observedAt: Schema.String,
  components: Schema.Array(PersistedListedComponentSchema)
});
const SnapshotFields = {
  orgId: Schema.String,
  writtenAt: Schema.String,
  generation: Schema.Number,
  inventory: Schema.Array(PersistedTypeInventorySchema),
  sobjects: Schema.Struct({
    list: PersistedSObjectSummarySchema.pipe(Schema.Array, Schema.optional),
    descriptions: Schema.Array(PersistedSObjectDescriptionSchema)
  }),
  tracking: Schema.Array(PersistedTrackingObservationSchema)
};
const OrgMetadataCatalogSnapshotV1Schema = Schema.Struct({
  version: Schema.Literal(1),
  ...SnapshotFields
});
const OrgMetadataCatalogSnapshotSchema = Schema.Struct({
  version: Schema.Literal(CATALOG_VERSION),
  ...SnapshotFields,
  metadataTypes: Schema.Array(PersistedMetadataTypeObservationSchema),
  metadataListings: Schema.Array(PersistedMetadataListingObservationSchema)
});
export type OrgMetadataCatalogSnapshot = typeof OrgMetadataCatalogSnapshotSchema.Type;

const snapshotSpanAttributes = (snapshot: OrgMetadataCatalogSnapshot) => ({
  orgId: snapshot.orgId,
  generation: snapshot.generation,
  inventoryTypeCount: snapshot.inventory.length,
  sobjectSummaryCount: snapshot.sobjects.list?.length ?? 0,
  sobjectDescriptionCount: snapshot.sobjects.descriptions.length,
  trackingObservationCount: snapshot.tracking.length,
  metadataTypeCount: snapshot.metadataTypes.length,
  metadataListingCount: snapshot.metadataListings.length
});

export class OrgMetadataCatalogStore extends Effect.Service<OrgMetadataCatalogStore>()('OrgMetadataCatalogStore', {
  accessors: true,
  dependencies: [FsService.Default, WorkspaceService.Default],
  effect: Effect.gen(function* () {
    const [fsService, workspaceService] = yield* Effect.all([FsService, WorkspaceService]);
    const saveSemaphore = yield* Effect.makeSemaphore(1);

    const getRootUri = Effect.fn('OrgMetadataCatalogStore.getRootUri')(function* (orgId: string) {
      const workspace = yield* workspaceService.getWorkspaceInfoOrThrow();
      return Utils.joinPath(workspace.uri, '.sf', 'orgs', yield* Encoding.encodeUriComponent(orgId), CATALOG_DIRECTORY);
    });

    const getSnapshotUri = Effect.fn('OrgMetadataCatalogStore.getSnapshotUri')(function* (orgId: string) {
      return Utils.joinPath(yield* getRootUri(orgId), CATALOG_FILE);
    });

    const load = Effect.fn('OrgMetadataCatalogStore.load')(function* (orgId: string) {
      const snapshotUri = yield* getSnapshotUri(orgId);
      if (!(yield* fsService.fileOrFolderExists(snapshotUri))) return undefined;
      const decoded = yield* fsService.readJSON(
        snapshotUri.toString(),
        Schema.Union(OrgMetadataCatalogSnapshotV1Schema, OrgMetadataCatalogSnapshotSchema)
      );
      const snapshot: OrgMetadataCatalogSnapshot =
        decoded.version === 1
          ? { ...decoded, version: CATALOG_VERSION, metadataTypes: [], metadataListings: [] }
          : decoded;
      if (snapshot.orgId !== orgId) {
        return yield* new OrgMetadataCatalogSnapshotOrgMismatchError({
          message: `Catalog snapshot org '${snapshot.orgId}' does not match '${orgId}'`
        });
      }
      yield* Effect.annotateCurrentSpan(snapshotSpanAttributes(snapshot));
      return snapshot;
    });

    const save = Effect.fn('OrgMetadataCatalogStore.save')(function* (snapshot: OrgMetadataCatalogSnapshot) {
      return yield* saveSemaphore.withPermits(1)(
        Effect.gen(function* () {
          // Consumers may activate Services outside a Salesforce project, with a global target org.
          // Check at write time so adding/removing the manifest takes effect without a reload.
          const workspace = yield* workspaceService.getWorkspaceInfo();
          if (
            workspace.isEmpty ||
            !(yield* fsService.fileOrFolderExists(Utils.joinPath(workspace.uri, 'sfdx-project.json')))
          ) {
            return;
          }
          const snapshotUri = yield* getSnapshotUri(snapshot.orgId);
          const stagingUri = URI.parse(`${snapshotUri.toString()}.__staging__`);
          const encoded = yield* Schema.encode(OrgMetadataCatalogSnapshotSchema)(snapshot);
          const content = JSON.stringify(encoded, null, 2);
          yield* fsService.safeWriteFile(stagingUri, content);
          yield* fsService.rename(stagingUri.toString(), snapshotUri.toString(), { overwrite: true });
          yield* Effect.annotateCurrentSpan({
            ...snapshotSpanAttributes(snapshot),
            byteCount: new TextEncoder().encode(content).byteLength
          });
          return snapshotUri;
        })
      );
    });

    return { getSnapshotUri, load, save };
  })
}) {}
