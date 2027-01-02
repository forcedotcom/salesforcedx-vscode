/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApiVersion } from '@salesforce/effect-schemas/branded';
import { ConfigKeyRegistry, ConfigResolver, SfCipher, SfHomeLayer, SfdxHomeLayer } from '@salesforce/sf-core';
import * as Node from '@salesforce/sf-core/node';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { URI, Utils } from 'vscode-uri';
import { SF_CONFIG_ISV_DEBUGGER_SID, SF_CONFIG_ISV_DEBUGGER_URL } from '../constants';

const ORG_API_VERSION = 'org-api-version';

const configResolverLayer = ConfigResolver.layer.pipe(
  Layer.provide([
    ConfigKeyRegistry.layer([
      {
        key: ORG_API_VERSION,
        envNames: ['SF_ORG_API_VERSION', 'SFDX_API_VERSION'],
        legacyKey: 'apiVersion'
      },
      {
        key: SF_CONFIG_ISV_DEBUGGER_SID,
        envNames: ['SF_ORG_ISV_DEBUGGER_SID'],
        legacyKey: 'isvDebuggerSid',
        sensitive: true
      },
      {
        key: SF_CONFIG_ISV_DEBUGGER_URL,
        envNames: ['SF_ORG_ISV_DEBUGGER_URL'],
        legacyKey: 'isvDebuggerUrl'
      }
    ]),
    Node.DirectoryWatchLayer,
    Node.FileLockLayer.pipe(Layer.provide(Node.ServicesLayer)),
    Node.SfEnvLayer,
    Node.ServicesLayer
  ])
);

/** sf-core 0.6.1 resolves CLI config for one directory pair. Check project config before the user's config. */
export const debuggerConfigLayer = (projectPath: string) => {
  const project = URI.file(projectPath);
  const localLayer = configResolverLayer.pipe(
    // Each resolver must capture its own state directories, not share a memoized instance.
    Layer.fresh,
    Layer.provide([
      SfHomeLayer(Utils.joinPath(project, '.sf').fsPath),
      SfdxHomeLayer(Utils.joinPath(project, '.sfdx').fsPath)
    ])
  );
  return Layer.effect(
    ConfigResolver,
    Effect.gen(function* () {
      const global = yield* ConfigResolver;
      const local = Context.get(yield* Layer.build(localLayer), ConfigResolver);
      return ConfigResolver.of({
        ...global,
        get: key =>
          local.get(key).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => global.get(key),
                onSome: info =>
                  Effect.succeedSome(info.provenance === 'global' ? { ...info, provenance: 'local' } : info)
              })
            )
          )
      });
    })
  ).pipe(Layer.provide(configResolverLayer.pipe(Layer.provide([Node.SfHomeLayer, Node.SfdxHomeLayer]))));
};

export const getDebuggerApiVersion = () =>
  ConfigResolver.use(config => config.get(ORG_API_VERSION)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: ({ value }) => Schema.decodeEffect(ApiVersion)(value).pipe(Effect.asSome)
      })
    )
  );

export const getIsvDebuggerCredentials = Effect.fn('getIsvDebuggerCredentials')(function* () {
  const config = yield* ConfigResolver;
  const sid = yield* config.get(SF_CONFIG_ISV_DEBUGGER_SID);
  const url = yield* config.get(SF_CONFIG_ISV_DEBUGGER_URL);
  if (Option.isNone(sid) || Option.isNone(url)) {
    return Option.none();
  }

  // The CLI encrypts the ISV session ID on disk; environment overrides are already plaintext.
  const accessToken =
    sid.value.provenance === 'env'
      ? sid.value.value
      : yield* SfCipher.use(cipher =>
          cipher.decrypt({ field: SF_CONFIG_ISV_DEBUGGER_SID, ciphertext: sid.value.value })
        );
  return Option.some({ instanceUrl: url.value.value, accessToken: Redacted.make(accessToken) });
});
