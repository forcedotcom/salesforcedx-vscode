/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  buildAllServicesLayer as buildSharedServicesLayer,
  ExtensionProviderService,
  getServicesApi
} from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import type { ExtensionContext } from 'vscode';
import { EXTENSION_NAME } from '../constants';
import { OrgBrowserRetrieveServiceLayer } from './orgBrowserMetadataRetrieveService';

/** Apply the Services-owned target-org guard. */
export const preventOrgChanges = <A, E, R>(command: Effect.Effect<A, E, R>) =>
  ExtensionProviderService.pipe(
    Effect.flatMap(provider => provider.getServicesApi),
    Effect.flatMap(api => api.v2.services.preventOrgChanges(command))
  );

/**
 * Factory for a Layer that provides all shared services plus the org-browser-specific
 * OrgBrowserRetrieveService (which needs only ExtensionProviderService, present in the shared build).
 */
export const buildAllServicesLayer: (
  context: ExtensionContext
) => Layer.Layer<
  | Layer.Success<ReturnType<typeof buildSharedServicesLayer>>
  | Declarationsalesforcevscodeservicesv2.NotificationModeService
  | Layer.Success<typeof OrgBrowserRetrieveServiceLayer>,
  Layer.Error<ReturnType<typeof buildSharedServicesLayer>>
> = (context: ExtensionContext) =>
  getServicesApi.pipe(
    Effect.map(api =>
      Layer.mergeAll(
        buildSharedServicesLayer(context, 'Salesforce Org Browser'),
        OrgBrowserRetrieveServiceLayer,
        api.v2.services.NotificationModeServiceLayer(
          EXTENSION_NAME,
          'sf-org-browser-notifications',
          'Salesforce: Org Browser Notifications'
        )
      )
    ),
    Layer.unwrap
  );

// eslint-disable-next-line functional/no-let
let AllServicesLayer: ReturnType<typeof buildAllServicesLayer>;

export const setAllServicesLayer = (layer: ReturnType<typeof buildAllServicesLayer>) => {
  AllServicesLayer = layer;
};

/**
 * Single persistent runtime for org-browser Effect executions.
 * Built once on first use to avoid rebuilding ComponentSetService and other
 * stateful services on each tree-node expansion
 */
type OrgBrowserRuntime = ManagedRuntime.ManagedRuntime<
  Layer.Success<ReturnType<typeof buildAllServicesLayer>>,
  Layer.Error<ReturnType<typeof buildAllServicesLayer>>
>;
// eslint-disable-next-line functional/no-let
let _orgBrowserRuntime: OrgBrowserRuntime | undefined;
export const getOrgBrowserRuntime = (): OrgBrowserRuntime =>
  (_orgBrowserRuntime ??= ManagedRuntime.make(AllServicesLayer));

export const disposeOrgBrowserRuntime = async (): Promise<void> => {
  if (_orgBrowserRuntime) {
    await _orgBrowserRuntime.dispose();
    _orgBrowserRuntime = undefined;
  }
};
