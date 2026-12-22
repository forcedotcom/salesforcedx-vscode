/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Semaphore from 'effect/Semaphore';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import type { URI } from 'vscode-uri';
import { discoverAuraProjects, writeAuraProjectConfiguration } from './projectSetup';
import { createAuraPluginConfiguration } from './typescriptPlugin';

/** Serialize discovery and its consumers; optional TypeScript/config-file failures cannot block markup roots. */
export const createAuraProjectRefresh = Effect.fn('aura:createProjectRefresh')(function* (
  extensionUri: URI,
  webHost: boolean
) {
  const channel = yield* (yield* (yield* ExtensionProviderService).getServicesApi).v2.services.ChannelService;
  const semaphore = yield* Semaphore.make(1);
  const configurePlugin = yield* createAuraPluginConfiguration(extensionUri, webHost);
  const configure = Effect.fn('aura:configureDiscoveredProjects')(function* (
    discovered: Effect.Success<ReturnType<typeof discoverAuraProjects>>
  ) {
    // The native TypeScript host may try to load the declaration as soon as it receives the configuration.
    yield* writeAuraProjectConfiguration(extensionUri, discovered).pipe(
      Effect.matchEffect({
        onFailure: error =>
          channel.appendToChannel(
            `Aura project files could not be written: ${String(error)}; language roots remain available.`
          ),
        onSuccess: () => Effect.void
      })
    );
    yield* configurePlugin(discovered.auraNamespaceRootUris).pipe(
      Effect.matchEffect({
        onFailure: error =>
          channel.appendToChannel(
            `Aura TypeScript plugin configuration failed: ${String(error)}; markup roots remain available.`
          ),
        onSuccess: () => Effect.void
      })
    );
  });
  const projects = yield* semaphore.withPermits(1)(
    Effect.gen(function* () {
      const discovered = yield* discoverAuraProjects();
      const snapshots = yield* SubscriptionRef.make(discovered);
      yield* configure(discovered);
      return snapshots;
    })
  );
  const refresh = semaphore.withPermits(1)(
    Effect.suspend(discoverAuraProjects).pipe(
      Effect.tap(discovered => SubscriptionRef.set(projects, discovered)),
      Effect.tap(configure),
      Effect.matchEffect({
        onFailure: error =>
          channel.appendToChannel(`Aura project discovery failed; retaining previous roots: ${String(error)}`),
        onSuccess: () => Effect.void
      })
    )
  );
  return { projects, refresh };
});
