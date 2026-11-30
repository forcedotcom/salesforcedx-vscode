/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isFunction, isRecord, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { extensions } from 'vscode';
import { type URI, Utils } from 'vscode-uri';

const pluginName = '@salesforce/aura-typescript-plugin';
// The built-in TypeScript extension exposes this API, but publishes no declaration package.
const GetApi = Schema.declare((value): value is (version: number) => unknown => isFunction(value));
const ConfigurePlugin = Schema.declare((value): value is (name: string, configuration: unknown) => void =>
  isFunction(value)
);
// API methods use private receiver state. Validate, but retain the original instance.
const TypeScriptExtension = Schema.declare(
  (value): value is { getAPI: Schema.Schema.Type<typeof GetApi> } => isRecord(value) && Schema.is(GetApi)(value.getAPI)
);
const TypeScriptApi = Schema.declare(
  (value): value is { configurePlugin: Schema.Schema.Type<typeof ConfigurePlugin> } =>
    isRecord(value) && Schema.is(ConfigurePlugin)(value.configurePlugin)
);

/** VS Code's browser TS host maps URI components into slash-separated host filenames. */
export const typescriptFileName =
  (webHost: boolean) =>
  (uri: URI): string =>
    webHost ? `/${uri.scheme}/${uri.authority || 'ts-nul-authority'}${uri.path}` : uri.fsPath;

export const configureAuraPlugin = Effect.fn('aura:configureTypeScriptPlugin')(function* (
  roots: readonly URI[],
  webHost: boolean
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channel = yield* api.services.ChannelService;
  const extension = extensions.getExtension<unknown>('vscode.typescript-language-features');
  if (isUndefined(extension)) {
    yield* channel.appendToChannel('Aura JavaScript support requires the built-in TypeScript extension.');
    return;
  }
  // Activate first: configurePlugin must reach the initialized built-in plugin manager.
  const exported = yield* Effect.tryPromise(() => extension.activate());
  const provider = Schema.decodeUnknownOption(TypeScriptExtension)(exported);
  const typescript = Option.flatMap(provider, value => Schema.decodeUnknownOption(TypeScriptApi)(value.getAPI(0)));
  if (Option.isNone(typescript)) {
    yield* channel.appendToChannel('Aura JavaScript support requires TypeScript extension API version 0.');
    return;
  }
  // Closing the final workspace must disable the plugin without resolving a state folder.
  if (roots.length === 0) {
    yield* Effect.sync(() => typescript.value.configurePlugin(pluginName, { enable: false, roots: [] }));
    return;
  }
  const declaration = Utils.joinPath(
    yield* (yield* api.services.ProjectService).getStateFolder(),
    'typings/aura/aura.d.ts'
  );
  yield* Effect.sync(() =>
    typescript.value.configurePlugin(pluginName, {
      enable: true,
      roots: roots.map(typescriptFileName(webHost)),
      declarationsPath: typescriptFileName(webHost)(declaration),
      activationMode: 'always'
    })
  );
});
