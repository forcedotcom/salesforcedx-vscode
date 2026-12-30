/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { OrgInfo } from '@salesforce/sf-core';
import * as Schema from 'effect/Schema';

const { username, orgId, instanceName, orgEdition, isScratch, isSandbox } = OrgInfo.fields;

/** Read only metadata so legacy auth files don't need to pass credential validation. */
export const SavedOrgMetadata = Schema.Struct({
  username: Schema.optional(username),
  orgId: orgId.pipe(Schema.NullOr, Schema.optional),
  instanceApiVersion: Schema.String.pipe(Schema.NullOr, Schema.optional),
  instanceName,
  orgEdition,
  namespacePrefix: Schema.String.pipe(Schema.NullOr, Schema.optional),
  isDevHub: Schema.optional(Schema.Boolean),
  isScratch,
  isSandbox
});

export type OrgAuthResult = {
  instanceUrl: OrgDisplayFields['instanceUrl'];
  accessToken: string;
  instanceApiVersion: string;
  sessionContext: Pick<
    typeof SavedOrgMetadata.Type,
    'username' | 'instanceName' | 'orgEdition' | 'isDevHub' | 'isScratch' | 'isSandbox'
  > & {
    orgId?: OrgDisplayUserResult['result']['orgId'];
    userId?: OrgDisplayUserResult['result']['id'];
    namespacePrefix?: string;
  };
};

type OrgDisplayFields = {
  instanceUrl: string;
  apiVersion?: string;
  username: string;
  // Liveness signals from `sf org display --json`. Optional because non-scratch orgs / older CLIs may
  // omit them; a dead scratch org (Deleted/expired) still returns a stale cached token, so these are
  // what let `tryUseExistingOrg` tell a reusable org from a dead one.
  status?: string;
  connectedStatus?: string;
  expirationDate?: string;
};
export type OrgDisplayResult = { result: OrgDisplayFields };

export type OrgDisplayUserResult = { result: { id: string; orgId: string } };
