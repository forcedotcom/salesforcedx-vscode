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
import { URI, Utils } from 'vscode-uri';
import {
  OrgMetadataShadowStore,
  OrgMetadataShadowStoreLayer,
  isOrgMetadataShadowUri
} from '../../../src/orgCatalog/orgMetadataShadowStore.js';
import { mountOrgCatalogWorkspace, OrgCatalogFsTestLayer } from '../support/orgCatalogFs.js';

const orgId = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const otherOrgId = Schema.decodeUnknownSync(OrgId)('00D000000000002');
const reference = { xmlName: 'ApexClass', fullName: 'Example' };
const graph = OrgMetadataShadowStoreLayer.pipe(Layer.provide(OrgCatalogFsTestLayer));
const readText = (uri: URI) =>
  Effect.promise(async () => new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));
const stage = Effect.fnUntraced(function* (revision: string, content = revision) {
  const store = yield* OrgMetadataShadowStore;
  const prepared = yield* store.prepare(orgId, reference, revision);
  const primaryUri = Utils.joinPath(prepared.stagingUri, 'classes', 'Example.cls');
  yield* Effect.promise(async () => {
    await vscode.workspace.fs.createDirectory(Utils.dirname(primaryUri));
    await vscode.workspace.fs.writeFile(primaryUri, new TextEncoder().encode(content));
  });
  return {
    orgId,
    reference,
    stagingUri: prepared.stagingUri,
    primaryUri,
    fileUris: [primaryUri],
    remoteLastModifiedDate: revision
  };
});

it.layer(graph, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect.each(['node', 'memfs'] as const)(
    'publishes actual %s files out of SDR-compatible staging, with isolated concurrent staging paths',
    (backend, { expect }) =>
      Effect.gen(function* () {
        const { uri } = yield* mountOrgCatalogWorkspace(backend);
        const store = yield* OrgMetadataShadowStore;
        const [first, second] = yield* Effect.all([stage('1'), stage('1')], { concurrency: 'unbounded' });
        expect(first.stagingUri.toString()).not.toBe(second.stagingUri.toString());
        expect(isOrgMetadataShadowUri(uri, first.stagingUri)).toBe(true);
        const published = yield* store.publish(first);
        expect(published?.primaryUri.path).toContain(
          '/metadata-shadow/ApexClass/Example/revisions/1/classes/Example.cls'
        );
        const restored = yield* store.get(orgId, reference, '1');
        expect(restored?.rootUri.toString()).toBe(published?.rootUri.toString());
        expect(restored?.primaryUri.toString()).toBe(published?.primaryUri.toString());
        expect(restored?.fileUris.map(file => file.toString())).toEqual(
          published?.fileUris.map(file => file.toString())
        );
        expect(restored?.materializedAt).toBe(published?.materializedAt);
        expect(yield* store.get(orgId, reference, '2')).toBeUndefined();
        expect(yield* store.get(otherOrgId, reference, '1')).toBeUndefined();
        expect(yield* readText(published!.primaryUri)).toBe('1');
        yield* Effect.promise(() => expect(vscode.workspace.fs.stat(first.stagingUri)).rejects.toBeDefined());
      })
  );

  effectTest.effect('retains three newest revisions plus any revision with an open document', ({ expect }) =>
    Effect.gen(function* () {
      yield* mountOrgCatalogWorkspace();
      const store = yield* OrgMetadataShadowStore;
      const first = yield* store.publish(yield* stage('1'));
      Object.defineProperty(vscode.workspace, 'textDocuments', {
        configurable: true,
        value: [{ uri: first!.primaryUri }]
      });
      yield* Effect.forEach(['2', '3', '4', '5'], revision => stage(revision).pipe(Effect.flatMap(store.publish)), {
        discard: true
      });
      expect(yield* store.get(orgId, reference, '1')).toBeDefined();
      expect(yield* store.get(orgId, reference, '2')).toBeUndefined();
      expect(yield* store.get(orgId, reference, '3')).toBeDefined();
      Object.defineProperty(vscode.workspace, 'textDocuments', { configurable: true, value: [] });
      yield* store.publish(yield* stage('6'));
      expect(yield* store.get(orgId, reference, '1')).toBeUndefined();
      expect(yield* store.get(orgId, reference, '3')).toBeUndefined();
    })
  );

  effectTest.effect(
    'restores an existing revision after failed replacement and rejects files outside staging',
    ({ expect }) =>
      Effect.gen(function* () {
        const { fs } = yield* mountOrgCatalogWorkspace();
        const store = yield* OrgMetadataShadowStore;
        const first = yield* store.publish(yield* stage('1', 'before'));
        const second = yield* stage('1', 'after');
        vi.mocked(vscode.workspace.fs.rename)
          .mockImplementationOnce((source, target) => fs.rename(source.path, target.path))
          .mockRejectedValueOnce(new Error('blocked replacement'));
        expect(yield* store.publish(second).pipe(Effect.flip)).toMatchObject({ _tag: 'FsServiceError' });
        expect(yield* readText(first!.primaryUri)).toBe('before');
        expect(
          yield* store.publish({ ...second, primaryUri: URI.parse('memfs:/outside.cls') }).pipe(Effect.flip)
        ).toMatchObject({
          _tag: 'OrgMetadataCatalogError'
        });
        expect(
          yield* store
            .publish({
              ...second,
              primaryUri: second.primaryUri.with({ scheme: 'https', authority: 'foreign.example' })
            })
            .pipe(Effect.flip)
        ).toMatchObject({ _tag: 'OrgMetadataCatalogError' });
        expect(
          yield* store
            .publish({ ...second, fileUris: [second.primaryUri.with({ authority: 'foreign.example' })] })
            .pipe(Effect.flip)
        ).toMatchObject({ _tag: 'OrgMetadataCatalogError' });
        const restored = yield* store.get(orgId, reference, '1');
        expect(restored?.primaryUri.toString()).toBe(first?.primaryUri.toString());
        expect(restored?.materializedAt).toBe(first?.materializedAt);
      })
  );

  effectTest.effect('retains the previous complete revision when staged primary output is missing', ({ expect }) =>
    Effect.gen(function* () {
      yield* mountOrgCatalogWorkspace();
      const store = yield* OrgMetadataShadowStore;
      const before = yield* store.publish(yield* stage('1', 'before'));
      const incomplete = yield* stage('1', 'incomplete');
      yield* Effect.promise(() => vscode.workspace.fs.delete(incomplete.primaryUri));
      expect(yield* store.publish(incomplete).pipe(Effect.flip)).toMatchObject({ _tag: 'FsServiceError' });
      const restored = yield* store.get(orgId, reference, '1');
      expect(restored?.materializedAt).toBe(before?.materializedAt);
      expect(yield* readText(restored!.primaryUri)).toBe('before');
    })
  );

  effectTest.effect(
    'does not let an undeletable obsolete backup block subsequent complete replacements',
    ({ expect }) =>
      Effect.gen(function* () {
        const { fs } = yield* mountOrgCatalogWorkspace();
        const store = yield* OrgMetadataShadowStore;
        yield* store.publish(yield* stage('1', 'first'));
        let blockBackupDelete = true;
        vi.spyOn(vscode.workspace.fs, 'delete').mockImplementation(async (uri, options) => {
          if (uri.path.endsWith('.__backup__') && blockBackupDelete) throw new Error('temporary backup lock');
          await fs.rm(uri.path, { recursive: options?.recursive ?? false });
        });
        yield* store.publish(yield* stage('1', 'second'));
        blockBackupDelete = false;
        yield* store.publish(yield* stage('1', 'third'));
        const latest = yield* store.get(orgId, reference, '1');
        expect(yield* readText(latest!.primaryUri)).toBe('third');
      })
  );

  effectTest.effect(
    'settles native revision pruning before cancellation releases publication ownership',
    ({ expect }) =>
      Effect.gen(function* () {
        const { fs } = yield* mountOrgCatalogWorkspace();
        const store = yield* OrgMetadataShadowStore;
        yield* Effect.forEach(['1', '2', '3'], revision => stage(revision).pipe(Effect.flatMap(store.publish)), {
          discard: true
        });
        const context = yield* Effect.context<OrgMetadataShadowStore>();
        const runPromise = Effect.runPromiseWith(context);
        yield* Effect.promise(async () => {
          const entered = Promise.withResolvers<void>();
          const release = Promise.withResolvers<void>();
          vi.spyOn(vscode.workspace.fs, 'delete').mockImplementation(async (uri, options) => {
            if (uri.path.endsWith('/revisions/1')) {
              entered.resolve();
              await release.promise;
            }
            await fs.rm(uri.path, { recursive: options?.recursive ?? false });
          });
          const fourth = await stage('4').pipe(runPromise);
          const publishing = store.publish(fourth).pipe(Effect.runForkWith(context));
          await entered.promise;
          const stopped = vi.fn<() => void>();
          const stopping = publishing.pipe(Fiber.interrupt, runPromise).then(stopped);
          let replacing: Promise<void> | undefined;
          try {
            await runPromise(Effect.yieldNow);
            expect(stopped).not.toHaveBeenCalled();
            const replaced = vi.fn<() => void>();
            const staged = await stage('1', 'replacement').pipe(runPromise);
            replacing = store.publish(staged).pipe(runPromise).then(replaced);
            await runPromise(Effect.yieldNow);
            expect(replaced).not.toHaveBeenCalled();
          } finally {
            release.resolve();
            await stopping;
            await replacing;
          }
        });
        const latest = yield* store.get(orgId, reference, '1');
        expect(yield* readText(latest!.primaryUri)).toBe('replacement');
      })
  );
});

it.layer(OrgCatalogFsTestLayer, { excludeTestServices: true })(effectTest => {
  effectTest.effect(
    'does not reuse abandoned component or batch staging directories after a new owner starts',
    ({ expect }) =>
      Effect.gen(function* () {
        yield* mountOrgCatalogWorkspace();
        // Close the old store before building its replacement against the same workspace.
        const { oldComponent, oldBatch } = yield* Effect.gen(function* () {
          const store = yield* OrgMetadataShadowStore;
          return { oldComponent: yield* stage('1', 'abandoned'), oldBatch: yield* store.prepareBatch(orgId) };
        }).pipe(Effect.provide(OrgMetadataShadowStoreLayer, { local: true }));

        yield* Effect.gen(function* () {
          const fresh = yield* OrgMetadataShadowStore;
          expect((yield* fresh.prepare(orgId, reference, '1')).stagingUri.toString()).not.toBe(
            oldComponent.stagingUri.toString()
          );
          expect((yield* fresh.prepareBatch(orgId)).toString()).not.toBe(oldBatch.toString());
          expect(yield* readText(oldComponent.primaryUri)).toBe('abandoned');
        }).pipe(Effect.provide(OrgMetadataShadowStoreLayer, { local: true }));
      })
  );
});
