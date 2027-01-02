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
import { SOQL_CONFIGURATION_NAME } from '../constants';

export const buildAllServicesLayer = (context: ExtensionContext) =>
  getServicesApi.pipe(
    Effect.map(api =>
      Layer.mergeAll(
        buildSharedServicesLayer(context, 'SOQL'),
        api.v2.services.NotificationModeServiceLayer(
          SOQL_CONFIGURATION_NAME,
          'sf-soql-notifications',
          'Salesforce: SOQL Notifications'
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
 * Single persistent runtime for all SOQL extension Effect executions.
 * Built once on first use to avoid rebuilding catalog dependencies and other
 * stateful services across sobject_metadata_request, sobjects_request, and code-completion calls.
 */
type SoqlRuntime = ManagedRuntime.ManagedRuntime<
  Layer.Success<ReturnType<typeof buildAllServicesLayer>>,
  Layer.Error<ReturnType<typeof buildAllServicesLayer>>
>;
// eslint-disable-next-line functional/no-let -- The runtime is created on first use and cleared after disposal.
let soqlRuntime: SoqlRuntime | undefined;
export const getSoqlRuntime = (): SoqlRuntime => (soqlRuntime ??= ManagedRuntime.make(allServicesLayer));

export const disposeSoqlRuntime = async (): Promise<void> => {
  const runtime = soqlRuntime;
  if (runtime) {
    await runtime.dispose();
    if (soqlRuntime === runtime) {
      soqlRuntime = undefined;
    }
  }
};
