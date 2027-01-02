/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  type OrgId,
  type OrgMetadataCatalogInternalEntry,
  artifactIdentitiesEqual,
  artifactIdentityKey,
  type ArtifactNamespace,
  type MetadataComponentArtifactIdentity,
  OrgMetadataComponentReference
} from '@salesforce/vscode-services/v2';
import { pipe } from 'effect/Function';

import * as HashMap from 'effect/HashMap';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';

const metadataComponentArtifactIdentity = (
  reference: OrgMetadataComponentReference,
  namespace: ArtifactNamespace = null
): MetadataComponentArtifactIdentity => ({
  kind: 'metadata-component',
  metadataType: reference.xmlName,
  namespace,
  name: reference.fullName
});

/** Identity key for a metadata component reference, independent of the org it was observed in. */
export const componentIdentity = (
  reference: OrgMetadataComponentReference,
  namespace: ArtifactNamespace = null
): string => artifactIdentityKey(metadataComponentArtifactIdentity(reference, namespace));

/**
 * Exact namespace lookup for new callers, with a simple-name compatibility fallback only when namespace is omitted.
 * The fallback preserves existing catalog APIs until their request references carry required-null namespace identity.
 */
export const findInventoryComponent = (
  components: HashMap.HashMap<string, OrgMetadataCatalogInternalEntry>,
  reference: OrgMetadataComponentReference,
  namespace?: ArtifactNamespace
): OrgMetadataCatalogInternalEntry | undefined => {
  if (isNotUndefined(namespace))
    return pipe(components, HashMap.get(componentIdentity(reference, namespace)), Option.getOrUndefined);
  const globalMatch = HashMap.get(components, componentIdentity(reference));
  if (Option.isSome(globalMatch)) return globalMatch.value;
  return [...HashMap.values(components)].find(
    entry =>
      Schema.is(OrgMetadataComponentReference)(entry.reference) &&
      artifactIdentitiesEqual(
        metadataComponentArtifactIdentity(entry.reference),
        metadataComponentArtifactIdentity(reference)
      )
  );
};

/**
 * Derives the set of SObject api names whose describe caches are affected by a
 * set of metadata references: a CustomObject affects itself, a CustomField
 * affects its parent object (the segment before the first `.`).
 */
export const referencesToAffectedSObjects = (
  references: readonly { readonly xmlName: string; readonly fullName: string }[]
): Set<string> =>
  new Set(
    references.flatMap(reference =>
      reference.xmlName === 'CustomObject'
        ? [reference.fullName]
        : reference.xmlName === 'CustomField'
          ? [reference.fullName.split('.')[0]]
          : []
    )
  );
export const typeCacheKey = (orgId: OrgId, xmlName: string): string => `${orgId}\0${xmlName}`;
export const sobjectDescriptionKey = (orgId: OrgId, apiName: string): string => `${orgId}\0${apiName}`;

export const metadataListingKey = (orgId: OrgId, xmlName: string, folder?: string): string =>
  `${orgId}\0${xmlName}\0${folder ?? ''}`;
