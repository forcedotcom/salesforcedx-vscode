/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import type * as vscode from 'vscode';
import { createLegacyServices, makeV4Host, Resource } from '../bridgeHost/host.js';

export const sdkConformance = async () => {
  const host = await makeV4Host();
  const legacy = await createLegacyServices(host.host);
  const context = { extension: { packageJSON: { name: 'apex-language-server', version: '1.2.3' } } } as vscode.ExtensionContext;
  const config = legacy.services.getSdkLayerConfigFromContext(context);
  const main = ManagedRuntime.make(legacy.services.SdkLayerFor(context));
  const worker = ManagedRuntime.make(legacy.services.SdkLayerFor({ ...config, extensionName: `${config.extensionName}-worker` }));
  try {
    const resource = await main.runPromise(Resource);
    await main.runPromise(Effect.void.pipe(Effect.withSpan('child'), Effect.withSpan('main')));
    await worker.runPromise(Effect.void.pipe(Effect.withSpan('worker')));
    const spans = host.sdk.spans();
    const parent = spans.find(span => span.name === 'main');
    const child = spans.find(span => span.name === 'child');
    return {
      serviceName: resource.attributes['service.name'],
      connectionString: config.connectionString,
      spanNames: spans.map(span => span.name),
      extensionNames: spans.map(span => span.resource.attributes['extension.name']),
      parentLinked: child?.parentSpanContext?.spanId === parent?.spanContext().spanId,
      sharedTrace: child?.spanContext().traceId === parent?.spanContext().traceId
    };
  } finally {
    await main.dispose();
    await worker.dispose();
    if (host.sdk.flushes() !== 2 || host.sdk.shutdowns() !== 2) {
      throw new Error(`Native SDK cleanup: flushes=${host.sdk.flushes()}, shutdowns=${host.sdk.shutdowns()}`);
    }
    await legacy.dispose();
    await host.dispose();
  }
};
