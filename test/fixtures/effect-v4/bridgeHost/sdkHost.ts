/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base';
import type { CompatibilityHost } from '@salesforce/vscode-services-v3-compat/host';
import * as Effect from 'effect/Effect';
import * as Ref from 'effect/Ref';

/** Real native SDK processors; no foreign Effect values are returned to V3. */
export const makeSdkHost = () => {
  const spans = Effect.runSync(Ref.make<readonly ReadableSpan[]>([]));
  const flushes = Effect.runSync(Ref.make(0));
  const shutdowns = Effect.runSync(Ref.make(0));
  const host: Pick<CompatibilityHost, 'getSdkLayerConfigFromContext' | 'getSdkConfiguration'> = {
    getSdkLayerConfigFromContext: context => ({
      extensionName: context.extension.packageJSON.name,
      extensionVersion: context.extension.packageJSON.version,
      connectionString: 'InstrumentationKey=fixture-key'
    }),
    getSdkConfiguration: config => ({
      resource: {
        serviceName: config.extensionName,
        serviceVersion: config.extensionVersion,
        attributes: { 'extension.name': config.extensionName, 'extension.version': config.extensionVersion }
      },
      spanProcessor: {
        onStart: () => {},
        onEnd: span => Effect.runSync(Ref.update(spans, current => [...current, span])),
        forceFlush: () => Effect.runPromise(Ref.update(flushes, current => current + 1)),
        shutdown: () => Effect.runPromise(Ref.update(shutdowns, current => current + 1))
      }
    })
  };
  return {
    host,
    spans: () => Effect.runSync(Ref.get(spans)),
    flushes: () => Effect.runSync(Ref.get(flushes)),
    shutdowns: () => Effect.runSync(Ref.get(shutdowns))
  };
};
