/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  type OrgId,
  MetadataRegistryService,
  FsService,
  parseDocumentUri,
  type OrgMetadataDocumentLocation
} from '@salesforce/vscode-services/v2';

import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { isNotUndefined } from 'effect/Predicate';
import * as vscode from 'vscode';
import { type URI } from 'vscode-uri';
import { OrgCatalogRemoteSource } from './orgCatalogRemoteSource.js';

const makeOrgCatalogDocuments = Effect.gen(function* () {
  const [fsService, remoteSource, registry] = yield* Effect.all([
    FsService,
    OrgCatalogRemoteSource,
    MetadataRegistryService
  ]);

  const readDocumentUri = Effect.fn('OrgCatalogDocuments.readDocumentUri')(function* (activeOrgId: OrgId, uri: URI) {
    const location = yield* parseDocumentUri(uri).pipe(
      Effect.provideService(MetadataRegistryService, registry),
      Effect.filterOrFail(
        (candidateLocation): candidateLocation is OrgMetadataDocumentLocation =>
          isNotUndefined(candidateLocation) && candidateLocation.orgId === activeOrgId,
        () => vscode.FileSystemError.FileNotFound(uri)
      )
    );
    const artifact = yield* remoteSource.materializePrimaryDocument(activeOrgId, location);
    return yield* fsService.readFile(artifact.primaryUri);
  });

  return {
    readDocumentUri
  } as const;
});
export class OrgCatalogDocuments extends Context.Service<
  OrgCatalogDocuments,
  Effect.Success<typeof makeOrgCatalogDocuments>
>()('@salesforce/vscode-services/internal/OrgCatalogDocuments') {}
export const OrgCatalogDocumentsLayer = Layer.effect(OrgCatalogDocuments, makeOrgCatalogDocuments);
