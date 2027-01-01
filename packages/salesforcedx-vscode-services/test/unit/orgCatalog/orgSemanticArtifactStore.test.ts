/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { OrgId } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import {
  OrgSemanticArtifactPersistence,
  OrgSemanticArtifactPersistenceLayer
} from '../../../src/orgCatalog/orgSemanticArtifactPersistence.js';
import {
  OrgSemanticArtifactStore,
  OrgSemanticArtifactStoreLayer,
  SemanticArtifactStoreKeyMismatchError,
  SemanticArtifactSerializationError,
  type SemanticArtifactStoreKey
} from '../../../src/orgCatalog/orgSemanticArtifactStore.js';
import { TransmogrifierServiceLayer } from '../../../src/core/transmogrifierService.js';
import { mountOrgCatalogWorkspace, OrgCatalogFsTestLayer } from '../support/orgCatalogFs.js';

const a = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const b = Schema.decodeUnknownSync(OrgId)('00D000000000002');
const key: SemanticArtifactStoreKey = {
  orgId: a,
  identity: { kind: 'sobject', namespace: null, name: 'Account' },
  provider: 'rest-api',
  projection: { kind: 'semantic-model', model: 'sobject' },
  capabilityVersion: '68.0',
  revision: null
};
const graph = OrgSemanticArtifactPersistenceLayer.pipe(
  Layer.provideMerge(Layer.mergeAll(OrgSemanticArtifactStoreLayer, TransmogrifierServiceLayer)),
  Layer.provide(OrgCatalogFsTestLayer)
);

it.layer(graph, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect.each(['node', 'memfs'] as const)(
    'isolates real %s artifacts by org, namespace, capability, revision; casing shares identity',
    (backend, { expect }) =>
      Effect.gen(function* () {
        yield* mountOrgCatalogWorkspace(backend);
        const store = yield* OrgSemanticArtifactStore;
        expect(yield* store.load(key)).toBeUndefined();
        const stored = yield* store.save(key, { fact: 'global' });
        const canonicalized = { ...key, identity: { ...key.identity, name: 'ACCOUNT' } };
        expect((yield* store.load(canonicalized))?.value).toEqual({ fact: 'global' });
        const otherKeys = [
          { ...key, orgId: b },
          { ...key, identity: { ...key.identity, namespace: 'pkg' } },
          { ...key, capabilityVersion: '69.0' },
          { ...key, revision: 'revision/1' }
        ];
        yield* Effect.forEach(
          otherKeys,
          other =>
            Effect.gen(function* () {
              expect(yield* store.load(other)).toBeUndefined();
              yield* store.save(other, { fact: 'other' });
            }),
          { discard: true }
        );
        expect((yield* store.load(key))?.value).toEqual({ fact: 'global' });
        yield* Effect.promise(() =>
          vscode.workspace.fs.writeFile(
            stored.uri,
            new TextEncoder().encode(
              JSON.stringify({ version: 1, key: { ...key, orgId: b }, writtenAt: stored.writtenAt, value: {} })
            )
          )
        );
        const mismatchError = yield* store.load(key).pipe(Effect.flip);
        expect(mismatchError).toBeInstanceOf(SemanticArtifactStoreKeyMismatchError);
        expect(mismatchError).toMatchObject({ _tag: 'SemanticArtifactStoreKeyMismatchError' });
      })
  );

  effectTest.effect(
    'keeps three revisions; failed replacement retains old bytes and cleans staging; serialization is typed',
    ({ expect }) =>
      Effect.gen(function* () {
        yield* mountOrgCatalogWorkspace();
        const store = yield* OrgSemanticArtifactStore;
        yield* Effect.forEach(['1', '2', '3', '4'], revision => store.save({ ...key, revision }, revision), {
          discard: true
        });
        expect(yield* store.load({ ...key, revision: '1' })).toBeUndefined();
        expect((yield* store.load({ ...key, revision: '2' }))?.value).toBe('2');
        const { uri } = yield* store.save(key, 'before');
        vi.mocked(vscode.workspace.fs.rename).mockRejectedValueOnce(new Error('rename blocked'));
        expect(yield* store.save(key, 'after').pipe(Effect.flip)).toMatchObject({ _tag: 'FsServiceError' });
        expect((yield* store.load(key))?.value).toBe('before');
        yield* Effect.promise(() =>
          expect(vscode.workspace.fs.stat(URI.parse(`${uri.toString()}.__staging__`))).rejects.toBeDefined()
        );
        const serializationError = yield* store.save(key, { big: 1n }).pipe(Effect.flip);
        expect(serializationError).toBeInstanceOf(SemanticArtifactSerializationError);
        expect(serializationError).toMatchObject({ _tag: 'SemanticArtifactSerializationError' });
      })
  );

  effectTest.effect(
    'hydrates canonical semantic payloads and rejects semantic identity not matching its manifest',
    ({ expect }) =>
      Effect.gen(function* () {
        yield* mountOrgCatalogWorkspace();
        const store = yield* OrgSemanticArtifactStore;
        const persistence = yield* OrgSemanticArtifactPersistence;
        yield* store.save(key, { kind: 'sobject', value: { identity: key.identity, fields: [], custom: false } });
        expect((yield* persistence.hydrate(key))?.value.identity).toEqual(key.identity);
        yield* store.save(key, {
          kind: 'sobject',
          value: { identity: { ...key.identity, namespace: 'pkg' }, fields: [] }
        });
        expect(yield* persistence.hydrate(key).pipe(Effect.flip)).toMatchObject({ _tag: 'TransmogrifierError' });
      })
  );

  effectTest.effect('keeps dot-segment namespace/name keys in separate durable partitions', ({ expect }) =>
    Effect.gen(function* () {
      yield* mountOrgCatalogWorkspace();
      const store = yield* OrgSemanticArtifactStore;
      const first = { ...key, identity: { ...key.identity, namespace: 'pkg', name: '..' } };
      const second = { ...key, identity: { ...key.identity, namespace: '.', name: '.' } };
      expect((yield* store.save(first, 'first')).uri.toString()).not.toBe(
        (yield* store.save(second, 'second')).uri.toString()
      );
      expect((yield* store.load(first))?.value).toBe('first');
      expect((yield* store.load(second))?.value).toBe('second');
    })
  );

  effectTest.effect('settles native pruning before cancellation releases publication ownership', ({ expect }) =>
    Effect.gen(function* () {
      const { fs } = yield* mountOrgCatalogWorkspace();
      const store = yield* OrgSemanticArtifactStore;
      yield* Effect.forEach(['1', '2', '3'], revision => store.save({ ...key, revision }, revision), { discard: true });
      const context = yield* Effect.context();
      const runPromise = Effect.runPromiseWith(context);
      yield* Effect.promise(async () => {
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        vi.spyOn(vscode.workspace.fs, 'delete').mockImplementation(async (uri, options) => {
          if (uri.path.endsWith('revision-1.json')) {
            entered.resolve();
            await release.promise;
          }
          await fs.rm(uri.path, { recursive: options?.recursive ?? false });
        });
        const publishing = store.save({ ...key, revision: '4' }, 'fourth').pipe(Effect.runForkWith(context));
        await entered.promise;
        const stopped = vi.fn<() => void>();
        const stopping = publishing.pipe(Fiber.interrupt, runPromise).then(stopped);
        let replacing: Promise<void> | undefined;
        try {
          await runPromise(Effect.yieldNow);
          expect(stopped).not.toHaveBeenCalled();
          const replaced = vi.fn<() => void>();
          replacing = store
            .save({ ...key, revision: '1' }, 'replacement')
            .pipe(runPromise)
            .then(replaced);
          await runPromise(Effect.yieldNow);
          expect(replaced).not.toHaveBeenCalled();
        } finally {
          release.resolve();
          await stopping;
          await replacing;
        }
      });
      expect((yield* store.load({ ...key, revision: '1' }))?.value).toBe('replacement');
    })
  );
});
