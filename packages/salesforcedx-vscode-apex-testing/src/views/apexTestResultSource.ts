/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ResultSource } from './apexTestResultsModel';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { ProgressLocation, Range, ViewColumn } from 'vscode';
import { nls } from '../messages';

class ApexTestResultSourceError extends Schema.TaggedError<ApexTestResultSourceError>()('ApexTestResultSourceError', {
  message: Schema.String
}) {}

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
  const resolveDestination = Effect.fnUntraced(function* () {
    yield* assertActiveOrg;
    if (source.kind === 'coverage') {
      return yield* catalog.resolveApexComponentById({ type: source.type, id: source.id }, orgId);
    }
    const reference =
      source.kind === 'test'
        ? source.reference
        : (yield* catalog.find({ evidence: source.references, resultKinds: ['component'] })).find(
            candidate => candidate._tag === 'component'
          )?.reference;
    if (!reference) return undefined;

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
    return workspace && { ...workspace, orgUri: org?.orgUri ?? workspace.orgUri };
  });

  const destination = yield* resolveDestination();
  if (!destination) {
    return yield* new ApexTestResultSourceError({ message: nls.localize('apex_test_results_source_missing') });
  }

  const resolveMissingSource = Effect.gen(function* () {
    if (missingSource === 'preview') return destination.orgUri;
    if (!destination.workspacePresenceAvailable) {
      return yield* new ApexTestResultSourceError({ message: nls.localize('apex_test_results_workspace_unavailable') });
    }
    return yield* api.v2.services.MetadataRetrieveService.use(service =>
      service.retrieve([destination.reference], {
        expectedOrgId: orgId,
        progressLocation: ProgressLocation.Notification
      })
    ).pipe(
      Effect.catchTag(
        'SourceTrackingConflictError',
        () => new ApexTestResultSourceError({ message: nls.localize('apex_test_results_source_conflict') })
      ),
      Effect.andThen(assertActiveOrg),
      Effect.andThen(
        source.kind === 'coverage'
          ? catalog.resolveApexComponentById({ type: source.type, id: source.id }, orgId)
          : catalog.resolveComponents([destination.reference]).pipe(Effect.map(([retrieved]) => retrieved))
      ),
      Effect.map(retrieved => retrieved?.workspaceUri)
    );
  });
  const uri = destination.workspaceUri ?? (yield* resolveMissingSource);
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
