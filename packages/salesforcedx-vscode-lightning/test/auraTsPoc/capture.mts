/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
// eslint-disable-next-line no-restricted-imports -- Standalone Node evidence collector, not an extension-host module.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('./', import.meta.url);
const readEvents = (name: string) =>
  Effect.tryPromise(() => readFile(new URL(`generated/${name}.log`, root), 'utf8')).pipe(
    Effect.flatMap(text =>
      Effect.forEach([...new Set(text.split('\n').filter(line => line.startsWith('timestamp=')))], line => {
        if (line.includes('aura-ts-poc loaded TypeScript'))
          return Effect.succeed([{ event: 'AURA_PLUGIN_LOADED', data: line }]);
        const match = /message=(AURA_[A-Z_]+) message="?([A-Za-z0-9+/=]+)"?$/.exec(line);
        return match
          ? Schema.decodeUnknown(Schema.StringFromBase64)(match[2]).pipe(
              Effect.flatMap(Schema.decodeUnknown(Schema.parseJson())),
              Effect.map(data => [{ event: match[1], data }])
            )
          : Effect.succeed([]);
      })
    ),
    Effect.map(records => records.flat())
  );
await Effect.runPromise(
  Effect.gen(function* () {
    yield* Effect.tryPromise(() => mkdir(new URL('evidence/', root), { recursive: true }));
    yield* Effect.forEach(['desktopAmbient', 'browserAmbient', 'desktopPlugin', 'browserPlugin'], name =>
      readEvents(name).pipe(
        Effect.flatMap(records =>
          Effect.tryPromise(() =>
            writeFile(new URL(`evidence/${name}.json`, root), JSON.stringify(records, undefined, 2))
          )
        )
      )
    );
    if (process.argv.includes('--snapshot-regression')) {
      const runs = yield* Effect.forEach(['browserDebug', 'browserDebugFixed'], name =>
        readEvents(name).pipe(
          Effect.map(records => ({
            log: `generated/${name}.log`,
            events: records.filter(
              record =>
                record.event === 'AURA_HOST_CHECKS' ||
                (record.event === 'AURA_PLUGIN_DIAGNOSTIC' &&
                  JSON.stringify(record.data).includes('/DemoController.js'))
            )
          }))
        )
      );
      yield* Effect.tryPromise(() =>
        writeFile(new URL('evidence/browserSnapshotRegression.json', root), JSON.stringify(runs, undefined, 2))
      );
    }
    const commit = '661626d0e72f97806550790a98fb87116c9db825';
    const workerPath = `.vscode-test-web/vscode-web-stable-${commit}/extensions/typescript-language-features/dist/browser/typescript/tsserver.web.js`;
    const worker = yield* Effect.tryPromise(() => readFile(new URL(`../../../../${workerPath}`, root), 'utf8'));
    const versionVariable = yield* Schema.decodeUnknown(Schema.NonEmptyString)(/version:\(\)=>(\w+)/.exec(worker)?.[1]);
    const version = yield* Schema.decodeUnknown(Schema.NonEmptyString)(
      new RegExp(`\\b${versionVariable}="([^"]+)"`).exec(worker)?.[1]
    );
    const hash = yield* Effect.tryPromise(() => crypto.subtle.digest('SHA-256', new TextEncoder().encode(worker)));
    yield* Effect.tryPromise(() =>
      writeFile(
        new URL('evidence/browserTypeScriptWorker.json', root),
        JSON.stringify(
          {
            commit,
            workerPath,
            servedPath: '/static/build/extensions/typescript-language-features/dist/browser/typescript/tsserver.web.js',
            version,
            sha256: Buffer.from(hash).toString('hex')
          },
          undefined,
          2
        )
      )
    );
  })
);
