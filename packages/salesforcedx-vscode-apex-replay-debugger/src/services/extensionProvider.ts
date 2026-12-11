/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { buildAllServicesLayer as buildBaseServicesLayer, getServicesApi } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { ExtensionContext } from 'vscode';

export const buildAllServicesLayer: (
  context: ExtensionContext,
  fallbackDisplayName: string
) => Layer.Layer<
  | Layer.Success<ReturnType<typeof buildBaseServicesLayer>>
  | Declarationsalesforcevscodeservicesv2.NotificationModeService,
  Layer.Error<ReturnType<typeof buildBaseServicesLayer>>
> = (context: ExtensionContext, fallbackDisplayName: string) =>
  getServicesApi.pipe(
    Effect.map(api =>
      Layer.merge(
        buildBaseServicesLayer(context, fallbackDisplayName),
        api.v2.services.NotificationModeServiceLayer(
          'salesforcedx-vscode-apex-replay-debugger',
          'sf-apex-replay-debugger-notifications',
          'Salesforce: Apex Replay Debugger Notifications'
        )
      )
    ),
    Layer.unwrap
  );

export let AllServicesLayer: ReturnType<typeof buildAllServicesLayer>;

export const setAllServicesLayer = (layer: ReturnType<typeof buildAllServicesLayer>) => {
  AllServicesLayer = layer;
};
