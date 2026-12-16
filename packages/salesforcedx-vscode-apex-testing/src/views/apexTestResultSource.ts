/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { OrgId, SalesforceVSCodeServicesApiV2 } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { ProgressLocation, Range, ViewColumn } from 'vscode';
import { nls } from '../messages';
import { toMetadataName, type ResultSource } from './apexTestResultsModel';

class ApexTestResultSourceError extends Schema.TaggedError<ApexTestResultSourceError>()('ApexTestResultSourceError', {
  message: Schema.String
}) {}

const ApexSourceIdentity = Schema.Struct({
  Name: Schema.String,
  NamespacePrefix: Schema.String.pipe(Schema.NullOr, Schema.optional)
});

const resolveReference = Effect.fn('ApexTestResults.resolveReference')(
  (services: SalesforceVSCodeServicesApiV2['v2']['services'], source: ResultSource, orgId: OrgId) =>
    Match.value(source).pipe(
      Match.discriminatorsExhaustive('kind')({
        test: ({ reference }) => Effect.succeed(reference),
        failure: ({ references }) =>
          services.OrgMetadataCatalog.use(catalog =>
            catalog.find({ evidence: references, resultKinds: ['component'] })
          ).pipe(Effect.map(candidates => candidates.find(candidate => candidate._tag === 'component')?.reference)),
        coverage: Effect.fnUntraced(function* ({ type, id }) {
          // The component ID disambiguates names shared across namespaces.
          const { records } = yield* services.QueryService.use(query =>
            query.query(
              {
                soql: `SELECT Name, NamespacePrefix FROM ${type} WHERE Id = '${id}' LIMIT 1`,
                tooling: true,
                orgId
              },
              ApexSourceIdentity
            )
          );
          return yield* records.pipe(
            Stream.runHead,
            Effect.map(record =>
              record.pipe(
                Option.map(({ Name, NamespacePrefix }) => ({ type, fullName: toMetadataName(Name, NamespacePrefix) })),
                Option.getOrUndefined
              )
            )
          );
        })
      })
    )
);

export type MissingApexSourceAction = 'preview' | 'retrieve';

export const openApexTestResultSource = Effect.fn('ApexTestResults.openSource')(function* (
  source: ResultSource,
  resultOrgId: string,
  missingSource: MissingApexSourceAction
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const targetOrg = yield* api.v2.services.TargetOrgRef;
  const assertActiveOrg = Effect.gen(function* () {
    const { orgId: activeOrgId } = yield* SubscriptionRef.get(targetOrg);
    if (activeOrgId?.slice(0, 15) === resultOrgId.slice(0, 15)) {
      return activeOrgId;
    }
    return yield* new ApexTestResultSourceError({ message: nls.localize('apex_test_results_org_changed') });
  });
  const orgId = yield* assertActiveOrg;
  const catalog = yield* api.v2.services.OrgMetadataCatalog;
  const reference = yield* resolveReference(api.v2.services, source, orgId);
  if (!reference) {
    return yield* new ApexTestResultSourceError({ message: nls.localize('apex_test_results_source_missing') });
  }

  const project = yield* api.v2.services.ProjectService;
  const namespace = yield* project.getProjectNamespace();
  const workspaceReference =
    namespace && reference.fullName.startsWith(`${namespace}__`)
      ? { ...reference, fullName: reference.fullName.slice(namespace.length + 2) }
      : reference;
  yield* assertActiveOrg;
  const [workspace, org] = yield* catalog.resolveComponents(
    missingSource === 'preview' && workspaceReference !== reference
      ? [workspaceReference, reference]
      : [workspaceReference]
  );

  const resolveMissingSource = Effect.gen(function* () {
    if (missingSource === 'preview') return (workspaceReference === reference ? workspace : org)?.orgUri;
    if (!workspace?.workspacePresenceAvailable) {
      return yield* new ApexTestResultSourceError({ message: nls.localize('apex_test_results_workspace_unavailable') });
    }
    return yield* api.v2.services.MetadataRetrieveService.use(service =>
      service.retrieve([workspaceReference], { expectedOrgId: orgId, progressLocation: ProgressLocation.Notification })
    ).pipe(
      Effect.catchTag(
        'SourceTrackingConflictError',
        () => new ApexTestResultSourceError({ message: nls.localize('apex_test_results_source_conflict') })
      ),
      Effect.andThen(assertActiveOrg),
      Effect.andThen(() => catalog.resolveComponents([workspaceReference])),
      Effect.map(([retrieved]) => retrieved?.workspaceUri)
    );
  });
  const uri = workspace?.workspaceUri ?? (yield* resolveMissingSource);
  if (!uri) {
    return yield* new ApexTestResultSourceError({ message: nls.localize('apex_test_results_source_missing') });
  }
  yield* assertActiveOrg;
  const position = source.kind === 'test' ? undefined : source.position;
  return yield* api.v2.services.FsService.use(service =>
    service.showTextDocument(uri, {
      preview: false,
      viewColumn: ViewColumn.Active,
      ...(position && { selection: new Range(position.line, position.column, position.line, position.column) })
    })
  );
});
