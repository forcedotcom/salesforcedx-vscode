/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { WorkspaceTypeInventory } from './orgCatalogInternalTypes.js';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import {
  type OrgId,
  FailedToBuildComponentSetError,
  MetadataRegistryService,
  MetadataRetrieveService,
  ProjectService,
  documentUris,
  type OrgMetadataComponentReference
} from '@salesforce/vscode-services/v2';

import * as Arr from 'effect/Array';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as HashMap from 'effect/HashMap';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { isError, isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import { type URI } from 'vscode-uri';
import { toUri } from '../vscode/uriUtils.js';
import { OrgCatalogMessages } from './orgCatalogMessages.js';
import { OrgCatalogState } from './orgCatalogState.js';

type WorkspaceInventory = {
  readonly namespace: string | null;
  readonly components: HashMap.HashMap<string, URI>;
  readonly workspacePresenceAvailable: boolean;
};

const unavailableWorkspaceInventory: WorkspaceInventory = {
  namespace: null,
  components: HashMap.empty(),
  workspacePresenceAvailable: false
};

const missingContentFileForError = (
  error: unknown
): { readonly metadataType: string; readonly metadataXmlPath: string; readonly contentPath: string } | undefined => {
  const cause = Schema.is(FailedToBuildComponentSetError)(error) ? error.cause : error;
  if (!isError(cause) || cause.name !== 'ExpectedSourceFilesError') return undefined;

  const marker = ': Expected source files for type ';
  const markerIndex = cause.message.indexOf(marker);
  if (markerIndex < 0) return undefined;

  const metadataXmlPath = cause.message.slice(0, markerIndex);
  if (!metadataXmlPath.endsWith('-meta.xml')) return undefined;
  const quotedType = cause.message.slice(markerIndex + marker.length);
  const metadataType = quotedType.startsWith("'") && quotedType.endsWith("'") ? quotedType.slice(1, -1) : quotedType;
  return {
    metadataType,
    metadataXmlPath,
    contentPath: metadataXmlPath.slice(0, -'-meta.xml'.length)
  };
};

const makeOrgCatalogWorkspace = Effect.gen(function* () {
  const messages = yield* OrgCatalogMessages;
  const [state, metadataRetrieveService, projectService, registry] = yield* Effect.all([
    OrgCatalogState,
    MetadataRetrieveService,
    ProjectService,
    MetadataRegistryService
  ]);
  const reportedWorkspaceScanErrors = new Set<string>();
  const reportWorkspaceScanFailure = Effect.fn('OrgCatalogWorkspace.reportWorkspaceScanFailure')(function* (
    xmlName: string | undefined,
    error: unknown
  ) {
    const missingContentFile = missingContentFileForError(error);
    const failure = Schema.is(FailedToBuildComponentSetError)(error) && error.cause ? error.cause : error;
    const description = getErrorMessage(failure);
    const message = missingContentFile
      ? messages.workspaceMissingContent(
          missingContentFile.metadataType,
          missingContentFile.metadataXmlPath,
          missingContentFile.contentPath
        )
      : messages.workspaceScanFailed(xmlName ?? 'workspace metadata', description);
    if (reportedWorkspaceScanErrors.has(message)) return;
    reportedWorkspaceScanErrors.add(message);
    yield* Effect.logError('Could not determine workspace metadata presence', { xmlName, error });
    yield* Effect.sync(() => {
      void vscode.window.showErrorMessage(message);
    });
  });

  const workspaceInventory = Effect.fn('OrgCatalogWorkspace.workspaceInventory')(
    (xmlName: string, fullNames: readonly string[]) =>
      Effect.gen(function* () {
        const [project, namespace] = yield* Effect.all([
          projectService.getSfProject(),
          projectService.getProjectNamespace()
        ]);
        const packageDirectories = project.getPackageDirectories().map(directory => directory.fullPath);
        const componentSet = yield* metadataRetrieveService.buildComponentSetFromSource(
          packageDirectories,
          Array.from(fullNames, fullName => ({ type: xmlName, fullName }))
        );
        const components = [...componentSet.getSourceComponents()].reduce((workspaceUris, component) => {
          if (component.type.name !== xmlName) return workspaceUris;
          // A decomposed parent has its bundle directory as content and its definition as xml.
          // Children have only xml, so this retains their individual artifact URI.
          const sourcePath =
            component.type.strategies?.adapter === 'decomposed'
              ? (component.xml ?? component.content)
              : (component.content ?? component.xml);
          if (!sourcePath) return workspaceUris;
          const candidate = toUri(sourcePath);
          const existing = pipe(workspaceUris, HashMap.get(component.fullName), Option.getOrUndefined);
          if (!existing || candidate.path.length < existing.path.length) {
            return HashMap.set(workspaceUris, component.fullName, candidate);
          }
          return workspaceUris;
        }, HashMap.empty<string, URI>());
        return { namespace, components, workspacePresenceAvailable: true } as const;
      }).pipe(
        Effect.catch(error => reportWorkspaceScanFailure(xmlName, error).pipe(Effect.as(unavailableWorkspaceInventory)))
      )
  );

  const scanWorkspaceInventory = Effect.fn('OrgCatalogWorkspace.scanWorkspaceInventory')((xmlName: string) =>
    workspaceInventory(xmlName, ['*'])
  );

  const findWorkspaceComponents = Effect.fn('OrgCatalogWorkspace.findWorkspaceComponents')(function* (
    references: readonly OrgMetadataComponentReference[]
  ) {
    const xmlNames = Arr.dedupe(references.map(reference => reference.xmlName));
    const inventories = yield* Effect.forEach(
      xmlNames,
      xmlName =>
        workspaceInventory(
          xmlName,
          references.filter(reference => reference.xmlName === xmlName).map(reference => reference.fullName)
        ).pipe(Effect.map(inventory => [xmlName, inventory] as const)),
      { concurrency: 10 }
    ).pipe(Effect.map(HashMap.fromIterable));
    const resolutions = references.map(reference => {
      const inventory = pipe(inventories, HashMap.get(reference.xmlName), Option.getOrUndefined);
      const workspaceUri = inventory
        ? pipe(inventory.components, HashMap.get(reference.fullName), Option.getOrUndefined)
        : undefined;
      return { reference, workspaceUri, workspacePresenceAvailable: inventory?.workspacePresenceAvailable ?? false };
    });
    yield* Effect.annotateCurrentSpan({
      metadataTypeCount: xmlNames.length,
      requestedComponentCount: references.length,
      workspaceMatchCount: resolutions.filter(resolution => isNotUndefined(resolution.workspaceUri)).length
    });
    return resolutions;
  });

  const getWorkspaceMetadataTypes = Effect.fn('OrgCatalogWorkspace.getWorkspaceMetadataTypes')(function* (
    orgId: OrgId
  ) {
    const cached = yield* state.getWorkspaceTypes(orgId);
    if (cached) return cached;
    const workspaceTypes = yield* Effect.gen(function* () {
      const project = yield* projectService.getSfProject();
      const packageDirectories = project.getPackageDirectories().map(directory => directory.fullPath);
      const componentSet = yield* metadataRetrieveService.buildComponentSetFromSource(packageDirectories, []);
      return {
        types: new Set([...componentSet.getSourceComponents()].map(component => component.type.name)),
        workspacePresenceAvailable: true
      } satisfies WorkspaceTypeInventory;
    }).pipe(
      Effect.catch(error =>
        reportWorkspaceScanFailure(undefined, error).pipe(
          Effect.as({ types: new Set<string>(), workspacePresenceAvailable: false })
        )
      )
    );
    yield* state.setWorkspaceTypes(orgId, workspaceTypes);
    return workspaceTypes;
  });

  /** Workspace presence for consumer-discovered refs; caller discovery is org-presence authority (no Metadata API inventory). */
  const resolveComponents = Effect.fn('OrgCatalogWorkspace.resolveComponents')(function* (
    orgId: OrgId,
    componentReferences: readonly OrgMetadataComponentReference[],
    options: { readonly prefer: 'workspace' | 'org' }
  ) {
    const xmlNames = Arr.dedupe(componentReferences.map(reference => reference.xmlName));
    const workspaceByType = yield* Effect.forEach(
      xmlNames,
      xmlName => scanWorkspaceInventory(xmlName).pipe(Effect.map(inventory => [xmlName, inventory] as const)),
      { concurrency: 10 }
    ).pipe(Effect.map(HashMap.fromIterable));
    const orgUris = yield* documentUris(componentReferences.map(reference => ({ orgId, ...reference }))).pipe(
      Effect.provideService(MetadataRegistryService, registry)
    );
    const resolutions = componentReferences.map((reference, index) => {
      const typeWorkspaceInventory = pipe(workspaceByType, HashMap.get(reference.xmlName), Option.getOrUndefined);
      const workspaceUri = typeWorkspaceInventory
        ? pipe(typeWorkspaceInventory.components, HashMap.get(reference.fullName), Option.getOrUndefined)
        : undefined;
      const orgUri = orgUris[index];
      return {
        reference,
        presence: workspaceUri ? ('both' as const) : ('org' as const),
        workspacePresenceAvailable: typeWorkspaceInventory?.workspacePresenceAvailable ?? false,
        preferredUri: options.prefer === 'workspace' && workspaceUri ? workspaceUri : orgUri,
        orgUri,
        ...(workspaceUri ? { workspaceUri } : {})
      };
    });
    yield* Effect.annotateCurrentSpan({
      componentCount: componentReferences.length,
      metadataTypeCount: xmlNames.length,
      workspaceComponentCount: resolutions.filter(resolution => resolution.presence === 'both').length
    });
    return resolutions;
  });
  return {
    findWorkspaceComponents,
    getWorkspaceMetadataTypes,
    resolveComponents,
    scanWorkspaceInventory
  } as const;
});

export class OrgCatalogWorkspace extends Context.Service<
  OrgCatalogWorkspace,
  Effect.Success<typeof makeOrgCatalogWorkspace>
>()('@salesforce/vscode-services/internal/OrgCatalogWorkspace') {}
export const OrgCatalogWorkspaceLayer = Layer.effect(OrgCatalogWorkspace, makeOrgCatalogWorkspace);
