/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Connection } from '@salesforce/core';
import {
  ConnectionService,
  InactiveOrgOperationError,
  NoTargetOrgConfiguredError,
  TargetOrgRef,
  orgIdFromConnection,
  type OrgId
} from '@salesforce/vscode-services/v2';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { ConnectionHost } from './connectionHost.js';

export type MetadataOperationOrgSnapshot = {
  readonly connection: Connection;
  readonly orgId: OrgId;
};

const makeMetadataOperationOrg = Effect.gen(function* () {
  const connections = yield* ConnectionService;
  const orgRef = yield* TargetOrgRef;
  const host = yield* ConnectionHost;
  const capture = Effect.fn('MetadataOperationOrg.capture')(function* (expectedOrgId?: OrgId) {
    const connection = yield* expectedOrgId
      ? connections.getConnectionForOrg(expectedOrgId)
      : connections.getConnection();
    const orgId = expectedOrgId ?? Option.getOrUndefined(orgIdFromConnection(connection));
    if (!orgId)
      return yield* new NoTargetOrgConfiguredError({ message: 'No active org identity is available for metadata' });
    return { connection, orgId };
  });
  const validate = Effect.fn('MetadataOperationOrg.validate')((org: Pick<MetadataOperationOrgSnapshot, 'orgId'>) =>
    SubscriptionRef.get(orgRef).pipe(
      Effect.filterOrFail(
        current => current.orgId === org.orgId,
        current =>
          new InactiveOrgOperationError({
            expectedOrgId: org.orgId,
            message: host.messages.orgChanged(org.orgId),
            ...(current.orgId ? { observedOrgId: current.orgId } : {})
          })
      ),
      Effect.asVoid
    )
  );
  return { capture, validate };
});

/** Capture an SDK connection and validate its org ID against the shared default-org ref. */
export class MetadataOperationOrg extends Context.Service<
  MetadataOperationOrg,
  Effect.Success<typeof makeMetadataOperationOrg>
>()('@salesforce/vscode-services/internal/MetadataOperationOrg') {}
export const MetadataOperationOrgLayer = Layer.effect(MetadataOperationOrg, makeMetadataOperationOrg);
