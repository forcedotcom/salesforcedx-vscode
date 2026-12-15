/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  type OrgId,
  ComponentSetService,
  MetadataRegistryService,
  MetadataRetrieveService,
  FsService,
  HashableUri,
  OrgMetadataCatalogError,
  documentUri,
  getTypeSuffix,
  type OrgMetadataComponentReference
} from '@salesforce/vscode-services/v2';

import { pathSuffixWithin } from '@salesforce/vscode-services/v2/uriComparison';

import * as Arr from 'effect/Array';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as HashMap from 'effect/HashMap';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Ref from 'effect/Ref';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { OrgMetadataShadowStore } from './orgMetadataShadowStore.js';

type RetrieveRequest = {
  readonly reference: OrgMetadataComponentReference;
  readonly expectedRemoteLastModifiedDate?: string;
};

type NonEmptyRetrieveRequests = readonly [RetrieveRequest, ...RetrieveRequest[]];

const uniqueHashableUris = (uris: readonly URI[]): readonly HashableUri[] => Arr.dedupe(uris.map(HashableUri.fromUri));
const sameMember = (left: { readonly type: string; readonly fullName: string }, right: OrgMetadataComponentReference) =>
  left.type.toLowerCase() === right.xmlName.toLowerCase() &&
  left.fullName.toLowerCase() === right.fullName.toLowerCase();

const sourceComponentFilePaths = (sourceComponent?: {
  readonly content?: string;
  readonly xml?: string;
  readonly walkContent: () => string[];
}): readonly string[] => [
  ...(sourceComponent?.content ? [sourceComponent.content] : []),
  ...(sourceComponent?.xml ? [sourceComponent.xml] : []),
  ...(sourceComponent ? [...sourceComponent.walkContent()] : [])
];

const makeOrgCatalogRemoteRetrieve = Effect.gen(function* () {
  const [componentSetService, fsService, metadataRetrieveService, registry, shadowStore] = yield* Effect.all([
    ComponentSetService,
    FsService,
    MetadataRetrieveService,
    MetadataRegistryService,
    OrgMetadataShadowStore
  ]);
  const listStagedFiles = Effect.fn('OrgCatalogRemoteRetrieve.listStagedFiles')(function* (rootUri: URI) {
    const initial: { readonly pending: readonly URI[]; readonly files: readonly URI[] } = {
      pending: [rootUri],
      files: []
    };
    const traversal = yield* Ref.make(initial);
    yield* Ref.get(traversal).pipe(
      Effect.flatMap(current =>
        fsService.readDirectoryWithTypes(current.pending[0]!).pipe(
          Effect.map(entries => ({
            pending: [
              ...current.pending.slice(1),
              ...entries.filter(entry => (entry.type & vscode.FileType.Directory) !== 0).map(entry => entry.uri)
            ],
            files: [
              ...current.files,
              ...entries.filter(entry => (entry.type & vscode.FileType.File) !== 0).map(entry => entry.uri)
            ]
          }))
        )
      ),
      Effect.tap(next => Ref.set(traversal, next)),
      Effect.repeat({ while: next => next.pending.length > 0 })
    );
    const result = yield* Ref.get(traversal);
    yield* Effect.annotateCurrentSpan('stagedFileCount', result.files.length);
    return result.files;
  });

  const sourceBasenames = Effect.fn('OrgCatalogRemoteRetrieve.sourceBasenames')(function* (
    orgId: OrgId,
    reference: OrgMetadataComponentReference
  ) {
    const logicalBasename = Utils.basename(
      yield* documentUri({ orgId, ...reference }).pipe(Effect.provideService(MetadataRegistryService, registry))
    );
    const leafName = reference.fullName.split(/[/.]/).at(-1) ?? reference.fullName;
    const suffix = yield* getTypeSuffix(reference.xmlName).pipe(
      Effect.provideService(MetadataRegistryService, registry)
    );
    return new Set<string>([
      logicalBasename,
      `${logicalBasename}-meta.xml`,
      ...(suffix ? [`${leafName}.${suffix}`, `${leafName}.${suffix}-meta.xml`] : [])
    ]);
  });

  const materializeBatch = Effect.fn('OrgCatalogRemoteRetrieve.materializeBatch')(function* (
    orgId: OrgId,
    requests: readonly RetrieveRequest[]
  ) {
    const stagingUri = yield* shadowStore.prepareBatch(orgId);
    const members = requests.map(({ reference }) => ({ type: reference.xmlName, fullName: reference.fullName }));
    const componentSet = yield* metadataRetrieveService.buildComponentSet(members);
    const nonEmptyComponentSet = yield* componentSetService.ensureNonEmptyComponentSet(componentSet);
    return yield* metadataRetrieveService
      .retrieveComponentSetToDirectory(nonEmptyComponentSet, stagingUri, { expectedOrgId: orgId })
      .pipe(
        Effect.flatMap(result =>
          Effect.gen(function* () {
            const sourceComponents = [...result.components.getSourceComponents()];
            const responses = result.getFileResponses();
            const stagedFiles = yield* listStagedFiles(stagingUri);
            const fileProperties = Arr.ensure(result.response.fileProperties);
            return yield* Effect.forEach(
              requests,
              request =>
                Effect.gen(function* () {
                  const { reference } = request;
                  const member = { type: reference.xmlName, fullName: reference.fullName };
                  const sourceComponent = sourceComponents.find(component =>
                    sameMember({ type: component.type.name, fullName: component.fullName }, reference)
                  );
                  const responsePaths = responses.flatMap(response =>
                    sameMember(response, reference) && response.filePath ? [response.filePath] : []
                  );
                  const basenames = yield* sourceBasenames(orgId, reference);
                  // SDR may report a decomposed component's directory alongside
                  // its files. Copying the directory after its contents creates
                  // the same destination twice, so only stage regular files.
                  const fileUris = yield* Effect.forEach(
                    Arr.dedupe([...result.components.getComponentFilenamesByNameAndType(member), ...responsePaths]),
                    path => fsService.toUri(path),
                    { concurrency: 'unbounded' }
                  ).pipe(
                    Effect.zipWith(
                      Effect.forEach(sourceComponentFilePaths(sourceComponent), path => fsService.toUri(path), {
                        concurrency: 'unbounded'
                      }),
                      (reportedUris, sourceComponentUris) =>
                        uniqueHashableUris([
                          ...reportedUris,
                          ...stagedFiles.filter(uri => basenames.has(Utils.basename(uri))),
                          ...sourceComponentUris
                        ])
                    ),
                    Effect.flatMap(Effect.filter(uri => fsService.isFile(uri.uri), { concurrency: 'unbounded' }))
                  );
                  const sourceContentUri = sourceComponent?.content
                    ? yield* fsService.toUri(sourceComponent.content)
                    : undefined;
                  const primaryUri =
                    (sourceContentUri
                      ? fileUris.find(uri => uri.uri.toString() === sourceContentUri.toString())
                      : undefined) ??
                    fileUris.find(
                      uri => basenames.has(Utils.basename(uri.uri)) && !uri.uri.path.endsWith('-meta.xml')
                    ) ??
                    fileUris.find(uri => !uri.uri.path.endsWith('-meta.xml')) ??
                    fileUris.find(uri => basenames.has(Utils.basename(uri.uri))) ??
                    fileUris[0];
                  if (!primaryUri) {
                    return yield* new OrgMetadataCatalogError({
                      cause: new Error('Retrieve completed without a readable source file'),
                      message: `Retrieved ${reference.xmlName} '${reference.fullName}', but no source file was produced`,
                      reference
                    });
                  }
                  const remoteLastModifiedDate =
                    request.expectedRemoteLastModifiedDate ??
                    fileProperties.find(property => property && sameMember(property, reference))?.lastModifiedDate;
                  const { stagingUri: componentStagingUri } = yield* shadowStore.prepare(
                    orgId,
                    reference,
                    remoteLastModifiedDate
                  );
                  return yield* Effect.gen(function* () {
                    const copiedUris = yield* Effect.forEach(
                      fileUris,
                      hashable => {
                        const uri = hashable.uri;
                        const relative = pathSuffixWithin(stagingUri, uri) ?? Utils.basename(uri);
                        const targetUri = Utils.joinPath(componentStagingUri, ...relative.split('/'));
                        return fsService
                          .createDirectory(Utils.dirname(targetUri))
                          .pipe(
                            Effect.andThen(fsService.copy(uri, targetUri)),
                            Effect.uninterruptible,
                            Effect.as([hashable, targetUri] as const)
                          );
                      },
                      { concurrency: 10 }
                    );
                    const copiedPrimaryUri = yield* pipe(
                      HashMap.fromIterable(copiedUris),
                      HashMap.get(primaryUri),
                      Option.match({
                        onNone: () =>
                          new OrgMetadataCatalogError({
                            cause: new Error(`Failed to stage ${reference.xmlName} '${reference.fullName}'`),
                            message: `Failed to stage ${reference.xmlName} '${reference.fullName}'`,
                            reference
                          }),
                        onSome: Effect.succeed
                      })
                    );
                    const artifact = yield* shadowStore.publish({
                      orgId,
                      reference,
                      stagingUri: componentStagingUri,
                      primaryUri: copiedPrimaryUri,
                      fileUris: copiedUris.map(([, targetUri]) => targetUri),
                      remoteLastModifiedDate
                    });
                    return artifact
                      ? { reference, artifact }
                      : yield* new OrgMetadataCatalogError({
                          cause: new Error('Published shadow artifact could not be resolved'),
                          message: `Failed to publish ${reference.xmlName} '${reference.fullName}'`,
                          reference
                        });
                  }).pipe(Effect.ensuring(fsService.safeDelete(componentStagingUri, { recursive: true })));
                }),
              { concurrency: 1 }
            );
          })
        ),
        Effect.ensuring(fsService.safeDelete(stagingUri, { recursive: true }))
      );
  });

  const materializeRetrievedComponents = Effect.fn('OrgCatalogRemoteRetrieve.materializeComponents')(function* (
    orgId: OrgId,
    requests: NonEmptyRetrieveRequests
  ) {
    // Keep SDK extraction outside revision-encoded paths, including for one member: the browser SDK decodes URI escapes.
    return yield* materializeBatch(orgId, requests);
  });

  return {
    materializeRetrievedComponents
  } as const;
});
export class OrgCatalogRemoteRetrieve extends Context.Service<
  OrgCatalogRemoteRetrieve,
  Effect.Success<typeof makeOrgCatalogRemoteRetrieve>
>()('@salesforce/vscode-services/internal/OrgCatalogRemoteRetrieve') {}
export const OrgCatalogRemoteRetrieveLayer = Layer.effect(OrgCatalogRemoteRetrieve, makeOrgCatalogRemoteRetrieve);
