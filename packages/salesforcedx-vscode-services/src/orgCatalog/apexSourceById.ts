/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  artifactNamespacesEqual,
  documentUri,
  FsService,
  MetadataDescribeService,
  MetadataRegistryService,
  OrgMetadataCatalogChangePubSub,
  ProjectService,
  QueryService,
  SalesforceId,
  type OrgId,
  type OrgMetadataCatalogApexComponentId,
  type OrgMetadataCatalogComponentResolution
} from '@salesforce/vscode-services/v2';
import * as Cache from 'effect/Cache';
import * as Data from 'effect/Data';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { ApexSourceTypeSchema } from './apexSourceTooling.js';
import { OrgCatalogWorkspace } from './orgCatalogWorkspace.js';

class ApexComponentKey extends Data.Class<OrgMetadataCatalogApexComponentId & { readonly orgId: OrgId }> {}

const ToolingIdentity = Schema.Struct({
  Name: Schema.String,
  NamespacePrefix: Schema.String.pipe(Schema.NullOr, Schema.optional)
});

export const makeApexSourceById = Effect.gen(function* () {
  const [describe, query, workspace, project, registry, fs, changes] = yield* Effect.all([
    MetadataDescribeService,
    QueryService,
    OrgCatalogWorkspace,
    ProjectService,
    MetadataRegistryService,
    FsService,
    OrgMetadataCatalogChangePubSub
  ]);

  const lookupIdentity = Effect.fn('OrgMetadataCatalog.lookupApexIdentity')(function* ({
    orgId,
    type,
    id
  }: ApexComponentKey) {
    const listed = yield* describe.listMetadataCached(type, undefined, orgId);
    const component = Option.getOrUndefined(listed)?.find(entry => entry.id?.slice(0, 15) === id);
    if (component) {
      const namespace = component.namespacePrefix;
      const prefix = namespace ? `${namespace}__` : '';
      const name = component.fullName.startsWith(prefix) ? component.fullName.slice(prefix.length) : component.fullName;
      return { name, namespace };
    }

    const { records } = yield* query.query(
      { soql: `SELECT Name, NamespacePrefix FROM ${type} WHERE Id = '${id}' LIMIT 1`, tooling: true, orgId },
      ToolingIdentity
    );
    return yield* records.pipe(
      Stream.runHead,
      Effect.map(Option.map(record => ({ name: record.Name, namespace: record.NamespacePrefix }))),
      Effect.map(Option.getOrUndefined)
    );
  });

  const identities = yield* Cache.makeWith(lookupIdentity, {
    capacity: 1024,
    timeToLive: exit => (Exit.isSuccess(exit) && exit.value ? Duration.minutes(10) : Duration.zero)
  });

  const resolveSource = Effect.fn('OrgMetadataCatalog.resolveApexSource')(function* (key: ApexComponentKey) {
    const identity = yield* Cache.get(identities, key);
    if (!identity) return undefined;

    const { name } = identity;
    const namespace = identity.namespace ?? '';
    const { orgId, type } = key;
    const fullName = namespace ? `${namespace}__${name}` : name;
    const workspaceNamespace = yield* project.getProjectNamespace();
    const sameNamespace = artifactNamespacesEqual(namespace === '' ? null : namespace, workspaceNamespace);
    const workspaceName = sameNamespace ? name : fullName;
    const [local] = yield* workspace.findWorkspaceComponents([{ xmlName: type, fullName: workspaceName }]);
    const orgUri = yield* documentUri({ orgId, xmlName: type, fullName }).pipe(
      Effect.provideService(MetadataRegistryService, registry)
    );
    // A bare org name can collide with a project-owned component.
    const namespaceCollision = !namespace && !sameNamespace && Boolean(local?.workspaceUri);
    const workspaceUri = namespaceCollision ? undefined : local?.workspaceUri;
    return {
      reference: { type, fullName: workspaceName },
      presence: workspaceUri ? 'both' : 'org',
      workspacePresenceAvailable: !namespaceCollision && (local?.workspacePresenceAvailable ?? false),
      preferredUri: workspaceUri ?? orgUri,
      orgUri,
      ...(workspaceUri ? { workspaceUri } : {})
    } satisfies OrgMetadataCatalogComponentResolution;
  });

  const resolutions = yield* Cache.makeWith(resolveSource, {
    capacity: 1024,
    timeToLive: exit => (Exit.isSuccess(exit) && exit.value?.workspaceUri ? Duration.minutes(10) : Duration.zero)
  });

  const invalidateResolutions = Cache.invalidateAll(resolutions);
  const invalidateIdentities = Cache.invalidateAll(identities).pipe(Effect.andThen(invalidateResolutions));
  const subscription = yield* PubSub.subscribe(changes);
  yield* Stream.fromSubscription(subscription).pipe(
    Stream.runForEach(change => {
      switch (change.kind) {
        case 'workspace':
          return change.events.some(
            event => event.type !== 'change' && /\.(cls|trigger)(-meta\.xml)?$/u.test(event.uri.path)
          )
            ? invalidateResolutions
            : Effect.void;
        case 'org':
          return invalidateIdentities;
        case 'operation':
          return change.event.operation !== 'retrieve' &&
            change.event.changes.some(component => Schema.is(ApexSourceTypeSchema)(component.metadataType))
            ? invalidateIdentities
            : Effect.void;
        case 'tracking':
          return change.references.some(reference => Schema.is(ApexSourceTypeSchema)(reference.xmlName))
            ? invalidateIdentities
            : Effect.void;
      }
    }),
    Effect.forkScoped
  );
  yield* project.projectConfigChanges.pipe(
    Stream.runForEach(() => invalidateResolutions),
    Effect.forkScoped
  );

  return Effect.fnUntraced(function* (component: OrgMetadataCatalogApexComponentId, orgId: OrgId) {
    if (!Schema.is(ApexSourceTypeSchema)(component.type) || !Schema.is(SalesforceId)(component.id)) return undefined;
    const key = new ApexComponentKey({ type: component.type, id: component.id.slice(0, 15), orgId });
    const resolution = yield* Cache.get(resolutions, key);
    const uri = resolution?.workspaceUri;
    if (!uri || (yield* fs.isFile(uri))) return resolution;
    yield* Cache.invalidateWhen(resolutions, key, cached => cached === resolution);
    return yield* Cache.get(resolutions, key);
  });
});
