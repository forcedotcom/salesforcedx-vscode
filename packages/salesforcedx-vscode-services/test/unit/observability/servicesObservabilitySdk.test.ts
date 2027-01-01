/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import type { Attributes } from '@opentelemetry/api';
import * as Effect from 'effect/Effect';
import { sdkConfigurationFor } from '#services-observability-sdk';
import { orgLayers } from '../../../src/core/defaultOrgRef';

const input = { extensionName: 'shim-probe', extensionVersion: '1.0.0' };

it.layer(orgLayers, { buildPerTest: true })('#services-observability-sdk vitest shim', effectTest => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  effectTest.effect('selects the web implementation when ESBUILD_PLATFORM is stubbed to web', ({ expect }) =>
    Effect.gen(function* () {
      vi.stubEnv('ESBUILD_PLATFORM', 'web');
      const attributes: Attributes = (yield* sdkConfigurationFor(input)).resource.attributes;
      expect(attributes['service.platform']).toBe('web');
    })
  );

  effectTest.effect('selects the node implementation by default', ({ expect }) =>
    Effect.gen(function* () {
      vi.stubEnv('ESBUILD_PLATFORM', 'node');
      const attributes: Attributes = (yield* sdkConfigurationFor(input)).resource.attributes;
      expect(attributes['service.platform']).toBeUndefined();
    })
  );
});
