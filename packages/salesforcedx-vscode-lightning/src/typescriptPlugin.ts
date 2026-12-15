/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { AuraFileSnapshot, AuraPluginConfiguration } from '@salesforce/aura-typescript-plugin/configuration';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Hash from 'effect/Hash';
import * as Option from 'effect/Option';
import { isFunction, isObject, isUndefined } from 'effect/Predicate';
import * as PubSub from 'effect/PubSub';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
import { extensions, workspace } from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { auraDeclarationUri, readOptional } from './projectSetup';

const pluginName = '@salesforce/aura-typescript-plugin';
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
// The built-in TypeScript extension exposes this API, but publishes no declaration package.
const GetApi = Schema.declare((value): value is (version: number) => unknown => isFunction(value));
const ConfigurePlugin = Schema.declare((value): value is (name: string, configuration: unknown) => void =>
  isFunction(value)
);
// API methods use private receiver state. Validate, but retain the original instance.
const TypeScriptExtension = Schema.declare(
  (value): value is { getAPI: Schema.Schema.Type<typeof GetApi> } => isObject(value) && Schema.is(GetApi)(value.getAPI)
);
const TypeScriptApi = Schema.declare(
  (value): value is { configurePlugin: Schema.Schema.Type<typeof ConfigurePlugin> } =>
    isObject(value) && Schema.is(ConfigurePlugin)(value.configurePlugin)
);

/** VS Code's browser TS host maps URI components into slash-separated host filenames. */
export const typescriptFileName =
  (webHost: boolean) =>
  (uri: URI): string =>
    webHost ? `/${uri.scheme}/${uri.authority || 'ts-nul-authority'}${uri.path}` : uri.fsPath;

const resolveAuraPluginConfiguration = Effect.fn('aura:resolveTypeScriptPluginConfiguration')(function* (
  roots: readonly URI[],
  webHost: boolean,
  auraFileSnapshots?: readonly Schema.Schema.Type<typeof AuraFileSnapshot>[]
) {
  const [firstRoot] = roots;
  if (isUndefined(firstRoot)) return { enable: false as const, roots: [] };
  // The plugin uses one contract for all roots. Pick the copy project setup writes for the first Aura root.
  const declaration = yield* auraDeclarationUri(firstRoot);
  return {
    enable: true as const,
    roots: roots.map(typescriptFileName(webHost)),
    declarationsPath: typescriptFileName(webHost)(declaration),
    activationMode: 'always' as const,
    ...(isUndefined(auraFileSnapshots) ? {} : { auraFileSnapshots })
  } satisfies Schema.Schema.Type<typeof AuraPluginConfiguration>;
});

const sendAuraPluginConfiguration = Effect.fn('aura:sendTypeScriptPluginConfiguration')(function* (
  configuration: Schema.Schema.Type<typeof AuraPluginConfiguration>,
  configurationIsCurrent: Effect.Effect<boolean> = Effect.succeed(true)
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channel = yield* api.v2.services.ChannelService;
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
  if (!(yield* configurationIsCurrent)) return;
  yield* Effect.sync(() => typescript.value.configurePlugin(pluginName, configuration));
});

export const configureAuraPlugin = Effect.fn('aura:configureTypeScriptPlugin')(
  (
    roots: readonly URI[],
    webHost: boolean,
    auraFileSnapshots?: readonly Schema.Schema.Type<typeof AuraFileSnapshot>[],
    configurationIsCurrent: Effect.Effect<boolean> = Effect.succeed(true)
  ) =>
    resolveAuraPluginConfiguration(roots, webHost, auraFileSnapshots).pipe(
      Effect.flatMap(configuration => sendAuraPluginConfiguration(configuration, configurationIsCurrent))
    )
);

/** Supply otherwise-unreadable sibling helpers to the native partial-semantic web server. */
export const createAuraPluginConfiguration = Effect.fn('aura:createPluginConfiguration')(function* (
  extensionUri: URI,
  webHost: boolean
) {
  if (!webHost) return (namespaceRoots: readonly URI[]) => configureAuraPlugin(namespaceRoots, webHost);
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const fs = yield* api.v2.services.FsService;
  const channel = yield* api.v2.services.ChannelService;
  const roots = yield* Ref.make<readonly URI[]>([]);
  const generation = yield* Ref.make(0);
  const disposed = yield* Ref.make(false);
  const lastPayload = yield* Ref.make<string | undefined>(undefined);
  const semaphore = yield* Semaphore.make(1);
  const updates = yield* PubSub.sliding<void>(1);
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  const pendingUpdates = yield* PubSub.subscribe(updates);
  const pendingFiles = yield* PubSub.subscribe(yield* api.v2.services.FileChangePubSub);
  const declarationText = yield* Effect.cached(
    fs.readFile(Utils.joinPath(extensionUri, 'dist/resources/typings/aura.d.ts'))
  );
  const eligible = (uri: URI) =>
    roots
      .pipe(Ref.get, runSync)
      .some(
        root => uri.scheme === root.scheme && uri.authority === root.authority && uri.path.startsWith(`${root.path}/`)
      );
  const notify = () => {
    generation.pipe(
      Ref.update(value => value + 1),
      Effect.andThen(PubSub.publish(updates, undefined)),
      runSync
    );
  };
  const helperUris = () =>
    Arr.dedupe(
      workspace.textDocuments
        .filter(document => eligible(document.uri) && /(?:Controller|Renderer)\.js$/.test(document.uri.path))
        .map(document =>
          document.uri.with({ path: document.uri.path.replace(/(?:Controller|Renderer)\.js$/, 'Helper.js') }).toString()
        )
    );
  const auraScript = (uri: URI) => eligible(uri) && /(?:Controller|Renderer|Helper)\.js$/.test(uri.path);
  const readSnapshots = Effect.fn('aura:readTypeScriptFileSnapshots')(function* (declarationsPath: string) {
    const helperSnapshots = yield* Effect.forEach(helperUris(), helper =>
      Effect.gen(function* () {
        const uri = URI.parse(helper);
        const document = workspace.textDocuments.find(candidate => candidate.uri.toString() === helper);
        return yield* (
          isUndefined(document)
            ? readOptional(uri).pipe(
                Effect.catchTag('FsServiceError', error =>
                  channel
                    .appendToChannel(`Aura helper snapshot unavailable: ${String(error)}`)
                    .pipe(Effect.as(Option.none<string>()))
                )
              )
            : Effect.succeed(Option.some(document.getText()))
        ).pipe(
          Effect.map(
            Option.map(text => ({ fileName: typescriptFileName(true)(uri), text, version: String(Hash.string(text)) }))
          )
        );
      })
    );
    const typings = yield* declarationText;
    return [
      { fileName: declarationsPath, text: typings, version: String(Hash.string(typings)) },
      ...helperSnapshots.flatMap(Option.toArray)
    ];
  });
  const send = semaphore.withPermits(1)(
    Effect.gen(function* () {
      const started = yield* Ref.get(generation);
      const currentRoots = yield* Ref.get(roots);
      const configurationIsCurrent = Ref.get(disposed).pipe(
        Effect.zipWith(Ref.get(generation), (closed, latest) => !closed && latest === started)
      );
      if (yield* Ref.get(disposed)) return;
      const resolved = yield* resolveAuraPluginConfiguration(currentRoots, true);
      if (!(yield* configurationIsCurrent)) return;
      const projectWide =
        workspace.getConfiguration().get<boolean>('js/ts.tsserver.web.projectWideIntellisense.enabled') ??
        workspace.getConfiguration().get<boolean>('typescript.tsserver.web.projectWideIntellisense.enabled');
      const configuration =
        resolved.enable && (!globalThis.crossOriginIsolated || projectWide === false)
          ? { ...resolved, auraFileSnapshots: yield* readSnapshots(resolved.declarationsPath) }
          : resolved;
      const payload = yield* encode(configuration);
      if (
        (yield* Ref.get(disposed)) ||
        started !== (yield* Ref.get(generation)) ||
        payload === (yield* Ref.get(lastPayload))
      )
        return;
      yield* sendAuraPluginConfiguration(configuration, configurationIsCurrent);
      if (!(yield* configurationIsCurrent)) return;
      yield* Ref.set(lastPayload, payload);
      yield* Effect.logDebug('Aura partial-semantic TypeScript file snapshots updated.');
    })
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => [
      workspace.onDidOpenTextDocument(document => {
        if (auraScript(document.uri)) notify();
      }),
      workspace.onDidCloseTextDocument(document => {
        if (auraScript(document.uri)) notify();
      }),
      workspace.onDidChangeTextDocument(event => {
        if (helperUris().includes(event.document.uri.toString())) notify();
      }),
      workspace.onDidChangeConfiguration(event => {
        if (
          event.affectsConfiguration('js/ts.tsserver.web.projectWideIntellisense.enabled') ||
          event.affectsConfiguration('typescript.tsserver.web.projectWideIntellisense.enabled')
        )
          notify();
      }),
      workspace.onDidChangeWorkspaceFolders(notify)
    ]),
    subscriptions => Effect.sync(() => subscriptions.forEach(subscription => subscription.dispose()))
  );
  // Invalidation cannot wait behind the serialized worker's asynchronous reads.
  yield* Stream.fromSubscription(pendingFiles).pipe(
    Stream.filter(event => helperUris().includes(event.uri.toString())),
    Stream.runForEach(() =>
      Ref.update(generation, value => value + 1).pipe(Effect.andThen(PubSub.publish(updates, undefined)))
    ),
    Effect.forkScoped
  );
  yield* Stream.fromSubscription(pendingUpdates).pipe(
    Stream.runForEach(() =>
      send.pipe(
        Effect.tapError(error => channel.appendToChannel(`Aura file snapshots failed: ${String(error)}`)),
        Effect.ignore
      )
    ),
    Effect.forkScoped
  );
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      yield* Ref.set(disposed, true);
      yield* Ref.update(generation, value => value + 1);
      yield* configureAuraPlugin([], true).pipe(
        Effect.tapError(error => channel.appendToChannel(`Aura file snapshot cleanup failed: ${String(error)}`)),
        Effect.ignore
      );
    })
  );
  return Effect.fn('aura:configurePluginRoots')(function* (nextRoots: readonly URI[]) {
    yield* Ref.set(roots, nextRoots);
    yield* Ref.update(generation, value => value + 1);
    yield* send;
  });
});
