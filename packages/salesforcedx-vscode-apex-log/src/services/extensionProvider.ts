/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { buildAllServicesLayer as buildBaseServicesLayer, getServicesApi } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as HashSet from 'effect/HashSet';
import * as Layer from 'effect/Layer';
import * as Ref from 'effect/Ref';
import type { ExtensionContext } from 'vscode';
import { APEX_LOG_SETTINGS_SECTION } from '../constants';
import { TraceFlagsContentProviderService } from '../traceFlags/traceFlagsContentProvider';
import {
  getOrCreateLogCollectorStateRef,
  getOrCreateTraceFlagRefreshSubscriptionRef,
  KnownLogIdsRef,
  LogCollectorStateRef,
  CurrentTraceFlags
} from './apexLogState';

const apexLogServicesLayer = Layer.mergeAll(
  TraceFlagsContentProviderService.layer,
  Layer.sync(CurrentTraceFlags, getOrCreateTraceFlagRefreshSubscriptionRef),
  Layer.sync(LogCollectorStateRef, getOrCreateLogCollectorStateRef),
  pipe(HashSet.empty<string>(), Ref.make, value => Layer.effect(KnownLogIdsRef, value))
);

export const buildAllServicesLayer: (
  context: ExtensionContext,
  fallbackDisplayName: string
) => Layer.Layer<
  | Layer.Success<ReturnType<typeof buildBaseServicesLayer>>
  | Declarationsalesforcevscodeservicesv2.NotificationModeService
  | Layer.Success<typeof apexLogServicesLayer>,
  Layer.Error<ReturnType<typeof buildBaseServicesLayer>>
> = (context: ExtensionContext, fallbackDisplayName: string) =>
  getServicesApi.pipe(
    Effect.map(api =>
      Layer.mergeAll(
        buildBaseServicesLayer(context, fallbackDisplayName),
        apexLogServicesLayer,
        api.v2.services.NotificationModeServiceLayer(
          APEX_LOG_SETTINGS_SECTION,
          'sf-apex-log-notifications',
          'Salesforce: Apex Log Notifications'
        )
      )
    ),
    Layer.unwrap
  );
