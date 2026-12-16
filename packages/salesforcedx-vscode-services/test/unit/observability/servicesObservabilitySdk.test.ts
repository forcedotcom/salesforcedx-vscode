/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { TargetOrgRef } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import { sdkConfigurationFor } from '#services-observability-sdk';
import { orgLayers } from '../../../src/core/defaultOrgRef';

const input = { extensionName: 'shim-probe', extensionVersion: '1.0.0' };

const runConfig = async () => {
  const orgOwner = ManagedRuntime.make(orgLayers);
  try {
    const ref = await orgOwner.runPromise(TargetOrgRef);
    const config = Effect.runSync(sdkConfigurationFor(input).pipe(Effect.provide(Layer.succeed(TargetOrgRef, ref))));
    const attributes: Record<string, string | undefined> = config.resource.attributes;
    return attributes;
  } finally {
    await orgOwner.dispose();
  }
};

describe('#services-observability-sdk vitest shim', () => {
  it('selects the web implementation when ESBUILD_PLATFORM is stubbed to web', async () => {
    vi.stubEnv('ESBUILD_PLATFORM', 'web');
    const attributes = await runConfig();
    expect(attributes['service.platform']).toBe('web');
  });

  it('selects the node implementation by default', async () => {
    vi.stubEnv('ESBUILD_PLATFORM', 'node');
    const attributes = await runConfig();
    expect(attributes['service.platform']).toBeUndefined();
  });
});
