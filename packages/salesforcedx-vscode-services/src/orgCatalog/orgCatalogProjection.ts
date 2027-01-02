/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ListedMetadataComponent, TypeInventory } from './orgCatalogInternalTypes.js';
import {
  type OrgId,
  type OrgMetadataCatalogInternalEntry as OrgMetadataCatalogEntry,
  type ArtifactNamespace,
  documentUri,
  OrgMetadataComponentReference
} from '@salesforce/vscode-services/v2';

import * as Arr from 'effect/Array';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as HashMap from 'effect/HashMap';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { type URI } from 'vscode-uri';
import { componentIdentity, findInventoryComponent } from './orgCatalogKeys.js';

export const mergeInventory = Effect.fn('mergeInventory')(function* ({
  orgId,
  xmlName,
  orgComponents,
  workspaceUris,
  workspacePresenceAvailable = true,
  workspaceNamespace = null,
  observedAt
}: {
  readonly orgId: OrgId;
  readonly xmlName: string;
  readonly orgComponents: readonly ListedMetadataComponent[];
  readonly workspaceUris: HashMap.HashMap<string, URI>;
  readonly workspacePresenceAvailable?: boolean;
  readonly workspaceNamespace?: ArtifactNamespace;
  readonly observedAt: string;
}) {
  const componentDocumentUri = (fullName: string) => documentUri({ orgId, xmlName, fullName: fullName || '__type__' });
  const orgInventory = yield* Effect.forEach(orgComponents, component =>
    componentDocumentUri(component.fullName).pipe(
      Effect.map(
        uri =>
          [
            componentIdentity({ xmlName, fullName: component.fullName }, component.namespacePrefix ?? null),
            {
              orgId,
              observedAt,
              provenance: component.provenance ?? ('metadata-api' as const),
              reference: { xmlName, fullName: component.fullName },
              documentUri: uri,
              name: component.fullName.split('/').at(-1) ?? component.fullName,
              kind: 'component',
              namespacePrefix: component.namespacePrefix,
              manageableState: component.manageableState,
              fileName: component.fileName,
              lastModifiedByName: component.lastModifiedByName,
              lastModifiedDate: component.lastModifiedDate,
              remoteLastModifiedDate: component.lastModifiedDate,
              inOrg: true,
              inWorkspace: false,
              ...(workspacePresenceAvailable ? {} : { workspacePresenceAvailable: false })
            } satisfies OrgMetadataCatalogEntry
          ] as const
      )
    )
  ).pipe(Effect.map(HashMap.fromIterable));
  return yield* pipe(
    workspaceUris,
    HashMap.toEntries,
    Effect.forEach(([fullName, workspaceUri]) => {
      const reference = { xmlName, fullName };
      const key = componentIdentity(reference, workspaceNamespace);
      const existing = pipe(orgInventory, HashMap.get(key), Option.getOrUndefined);
      return (existing ? Effect.succeed(existing.documentUri) : componentDocumentUri(fullName)).pipe(
        Effect.zipWith(
          DateTime.now,
          (uri, now) =>
            [
              key,
              {
                orgId,
                observedAt: existing?.observedAt ?? DateTime.formatIso(now),
                provenance: existing ? ('metadata-api+workspace' as const) : ('workspace' as const),
                reference:
                  existing && Schema.is(OrgMetadataComponentReference)(existing.reference)
                    ? existing.reference
                    : reference,
                documentUri: uri,
                name: existing?.name ?? fullName.split('/').at(-1) ?? fullName,
                kind: 'component' as const,
                namespacePrefix: existing?.namespacePrefix ?? workspaceNamespace ?? undefined,
                manageableState: existing?.manageableState,
                fileName: existing?.fileName,
                lastModifiedByName: existing?.lastModifiedByName,
                lastModifiedDate: existing?.lastModifiedDate,
                remoteLastModifiedDate: existing?.remoteLastModifiedDate,
                inOrg: existing?.inOrg ?? false,
                inWorkspace: true,
                workspaceUri
              } satisfies OrgMetadataCatalogEntry
            ] as const
        )
      );
    }),
    Effect.map(HashMap.fromIterable),
    Effect.map(workspaceInventory => HashMap.union(orgInventory, workspaceInventory))
  );
});

export const projectChildren = Effect.fn('projectChildren')(function* (
  orgId: OrgId,
  xmlName: string,
  parentFullName: string | undefined,
  inventory: TypeInventory
) {
  const prefix = parentFullName ? `${parentFullName}/` : '';
  const inventoryFullNames = pipe(
    HashMap.toValues(inventory.components),
    Arr.filterMap(component =>
      Schema.is(OrgMetadataComponentReference)(component.reference)
        ? Result.succeed(component.reference.fullName)
        : Result.fail(undefined)
    ),
    Arr.appendAll(HashMap.keys(inventory.folders))
  );
  return yield* pipe(
    inventoryFullNames,
    Arr.filterMap(fullName => {
      const name = fullName.startsWith(prefix) ? fullName.slice(prefix.length).split('/')[0] : undefined;
      return name ? Result.succeed(name) : Result.fail(undefined);
    }),
    Arr.dedupe,
    Effect.forEach(
      name =>
        Effect.gen(function* () {
          const fullName = `${prefix}${name}`;
          const component = findInventoryComponent(inventory.components, { xmlName, fullName });
          const folder = pipe(inventory.folders, HashMap.get(fullName), Option.getOrUndefined);
          if (!folder && !inventoryFullNames.some(candidate => candidate.startsWith(`${fullName}/`)) && component)
            return { ...component, name };
          const descendants = HashMap.toValues(inventory.components).filter(
            entry =>
              Schema.is(OrgMetadataComponentReference)(entry.reference) &&
              entry.reference.fullName.startsWith(`${fullName}/`)
          );
          return {
            orgId,
            observedAt: inventory.observedAt,
            provenance:
              isNotUndefined(folder) || descendants.some(entry => entry.inOrg)
                ? descendants.some(entry => entry.inWorkspace)
                  ? ('metadata-api+workspace' as const)
                  : ('metadata-api' as const)
                : ('workspace' as const),
            reference: { xmlName, fullName },
            documentUri: yield* documentUri({ orgId, xmlName, fullName: fullName || '__type__' }),
            name,
            kind: 'folder' as const,
            namespacePrefix: folder?.namespacePrefix,
            manageableState: folder?.manageableState,
            lastModifiedByName: folder?.lastModifiedByName,
            lastModifiedDate: folder?.lastModifiedDate,
            remoteLastModifiedDate: folder?.lastModifiedDate,
            inOrg: isNotUndefined(folder) || descendants.some(entry => entry.inOrg),
            inWorkspace: descendants.some(entry => entry.inWorkspace),
            ...(inventory.workspacePresenceAvailable === false ? { workspacePresenceAvailable: false } : {})
          };
        }),
      { concurrency: 'unbounded' }
    ),
    Effect.map(children => children.toSorted((left, right) => left.name.localeCompare(right.name)))
  );
});
