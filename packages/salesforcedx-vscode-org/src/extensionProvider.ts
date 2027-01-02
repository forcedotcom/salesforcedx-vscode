/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { buildAllServicesLayer as buildSharedServicesLayer, getServicesApi } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import type { ExtensionContext } from 'vscode';

/**
 * Layer providing all services from SalesforceVSCodeServicesApi plus NotificationModeService
 * for notification configuration.
 */
export const buildAllServicesLayer = (context: ExtensionContext) =>
  getServicesApi.pipe(
    Effect.map(api =>
      Layer.mergeAll(
        buildSharedServicesLayer(context, 'Salesforce Org Management'),
        api.v2.services.NotificationModeServiceLayer(
          'salesforcedx-vscode-org',
          'sf-org-notifications',
          'Salesforce: Org Notifications'
        )
      )
    ),
    Layer.unwrap
  );

// eslint-disable-next-line functional/no-let -- VS Code supplies the context during activation, before the runtime is used.
let allServicesLayer: ReturnType<typeof buildAllServicesLayer>;

export const setAllServicesLayer = (layer: ReturnType<typeof buildAllServicesLayer>) => {
  allServicesLayer = layer;
};

/**
 * Single persistent runtime for org extension Effect executions.
 * Built once on first use to avoid rebuilding services across commands.
 */
/** Services provided by the org runtime (the `R` channel an Effect may require when run via {@link getOrgRuntime}). */
type OrgRuntimeContext = Layer.Success<ReturnType<typeof buildAllServicesLayer>>;

type OrgRuntime = ManagedRuntime.ManagedRuntime<
  OrgRuntimeContext,
  Layer.Error<ReturnType<typeof buildAllServicesLayer>>
>;
// eslint-disable-next-line functional/no-let -- The runtime is created on first use and cleared after disposal.
let orgRuntime: OrgRuntime | undefined;

export const getOrgRuntime = (): OrgRuntime => (orgRuntime ??= ManagedRuntime.make(allServicesLayer));

export const disposeOrgRuntime = async (): Promise<void> => {
  const runtime = orgRuntime;
  if (runtime) {
    await runtime.dispose();
    if (orgRuntime === runtime) {
      orgRuntime = undefined;
    }
  }
};

/** Reset the cached runtime when the services layer changes between tests. */
export const resetOrgRuntimeForTesting = (): void => {
  orgRuntime = undefined;
};
