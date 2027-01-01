/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { buildAllServicesLayer as buildBaseServicesLayer, getServicesApi } from '@salesforce/effect-ext-utils';
import { toolingSessionsLayer } from '@salesforce/salesforcedx-apex-debugger';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { ExtensionContext } from 'vscode';

export const buildAllServicesLayer = (context: ExtensionContext, fallbackDisplayName: string) =>
  getServicesApi.pipe(
    Effect.map(api =>
      Layer.mergeAll(
        buildBaseServicesLayer(context, fallbackDisplayName),
        api.v2.services.NotificationModeServiceLayer(
          'salesforcedx-vscode-apex-debugger',
          'sf-apex-debugger-notifications',
          'Salesforce: Apex Interactive Debugger Notifications'
        ),
        toolingSessionsLayer()
      )
    ),
    Layer.unwrap
  );

export let AllServicesLayer: ReturnType<typeof buildAllServicesLayer>;

export const setAllServicesLayer = (layer: ReturnType<typeof buildAllServicesLayer>) => {
  AllServicesLayer = layer;
};
