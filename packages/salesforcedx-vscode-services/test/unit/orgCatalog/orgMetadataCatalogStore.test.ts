/*
 * Copyright (c) 2026, salesforce.com, inc.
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
  OrgMetadataCatalogStore,
  OrgMetadataCatalogStoreLayer,
  type OrgMetadataCatalogSnapshot
} from '../../../src/orgCatalog/orgMetadataCatalogStore.js';
import { mountOrgCatalogWorkspace, OrgCatalogFsTestLayer } from '../support/orgCatalogFs.js';

const a = Schema.decodeUnknownSync(OrgId)('00D000000000001');
const b = Schema.decodeUnknownSync(OrgId)('00D000000000002');
const snapshot = (orgId = a, generation = 1): OrgMetadataCatalogSnapshot => ({
  version: 2,
  orgId,
  writtenAt: '2026-10-30T00:00:00.000Z',
  generation,
  inventory: [],
  sobjects: { descriptions: [] },
  tracking: [],
  metadataTypes: [],
  metadataListings: []
});
const graph = OrgMetadataCatalogStoreLayer.pipe(Layer.provide(OrgCatalogFsTestLayer));
const mountSfdxWorkspace = (backend?: Parameters<typeof mountOrgCatalogWorkspace>[0]) =>
  mountOrgCatalogWorkspace(backend).pipe(
    Effect.tap(({ uri }) =>
      Effect.promise(() =>
        vscode.workspace.fs.writeFile(Utils.joinPath(uri, 'sfdx-project.json'), new TextEncoder().encode('{}'))
      )
    )
  );

it.layer(graph, { buildPerTest: true, excludeTestServices: true })(effectTest => {
  effectTest.effect.each(['node', 'memfs'] as const)(
    'round-trips actual %s snapshots and rejects another org in the requested partition',
    (backend, { expect }) =>
      Effect.gen(function* () {
        yield* mountSfdxWorkspace(backend);
        const store = yield* OrgMetadataCatalogStore;
        expect(yield* store.load(a)).toBeUndefined();
        yield* store.save(snapshot());
        const uri = yield* store.getSnapshotUri(a);
        expect(yield* store.load(a)).toEqual(snapshot());
        yield* Effect.promise(() =>
          vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(JSON.stringify(snapshot(b))))
        );
        expect(yield* store.load(a).pipe(Effect.flip)).toMatchObject({
          _tag: 'OrgMetadataCatalogSnapshotOrgMismatchError'
        });
      })
  );

  effectTest.effect.each(['node', 'memfs'] as const)(
    'does not write catalog state in a non-SFDX %s workspace and starts persisting when its project is added',
    (backend, { expect }) =>
      Effect.gen(function* () {
        const { uri: workspaceUri } = yield* mountOrgCatalogWorkspace(backend);
        const store = yield* OrgMetadataCatalogStore;
        const uri = yield* store.getSnapshotUri(a);
        const manifest = Utils.joinPath(workspaceUri, 'sfdx-project.json');
        yield* store.save(snapshot());
        expect(vscode.workspace.fs.createDirectory).not.toHaveBeenCalled();
        expect(vscode.workspace.fs.writeFile).not.toHaveBeenCalled();
        expect(vscode.workspace.fs.rename).not.toHaveBeenCalled();

        yield* Effect.promise(() => vscode.workspace.fs.writeFile(manifest, new TextEncoder().encode('{}')));
        yield* store.save(snapshot());
        expect(yield* store.load(a)).toEqual(snapshot());
        expect(
          vi
            .mocked(vscode.workspace.fs.rename)
            .mock.calls.map(([from, to, options]) => [from.toString(), to.toString(), options])
        ).toEqual([[`${uri.toString()}.__staging__`, uri.toString(), { overwrite: true }]]);

        yield* Effect.promise(() => vscode.workspace.fs.delete(manifest));
        yield* store.save(snapshot(a, 2));
        expect((yield* store.load(a))?.generation).toBe(1);
      })
  );

  effectTest.effect(
    'migrates version1 snapshots without fabricating metadata type/listing observations',
    ({ expect }) =>
      Effect.gen(function* () {
        yield* mountSfdxWorkspace();
        const store = yield* OrgMetadataCatalogStore;
        yield* store.save(snapshot());
        const uri = yield* store.getSnapshotUri(a);
        const { metadataTypes: _types, metadataListings: _listings, ...v1 } = snapshot();
        yield* Effect.promise(() =>
          vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(JSON.stringify({ ...v1, version: 1 })))
        );
        expect(yield* store.load(a)).toEqual(snapshot());
      })
  );

  effectTest.effect(
    'leaves the previous snapshot intact when atomic replacement fails and removes staging output',
    ({ expect }) =>
      Effect.gen(function* () {
        yield* mountSfdxWorkspace();
        const store = yield* OrgMetadataCatalogStore;
        yield* store.save(snapshot());
        const uri = yield* store.getSnapshotUri(a);
        vi.mocked(vscode.workspace.fs.rename).mockRejectedValueOnce(new Error('rename blocked'));
        expect(yield* store.save(snapshot(a, 2)).pipe(Effect.flip)).toMatchObject({ _tag: 'FsServiceError' });
        expect((yield* store.load(a))?.generation).toBe(1);
        yield* Effect.promise(() =>
          expect(vscode.workspace.fs.stat(URI.parse(`${uri.toString()}.__staging__`))).rejects.toBeDefined()
        );
      })
  );

  effectTest.effect('settles an already-started native write/rename before cancellation releases it', ({ expect }) =>
    Effect.gen(function* () {
      const { fs } = yield* mountSfdxWorkspace();
      const store = yield* OrgMetadataCatalogStore;
      yield* store.save(snapshot());
      const context = yield* Effect.context();
      yield* Effect.promise(async () => {
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        vi.mocked(vscode.workspace.fs.rename).mockImplementationOnce(async (source, target) => {
          entered.resolve();
          await release.promise;
          await fs.rename(source.path, target.path);
        });
        const saving = store.save(snapshot(a, 2)).pipe(Effect.runForkWith(context));
        await entered.promise;
        const finished = vi.fn<() => void>();
        const cancelled = saving.pipe(Fiber.interrupt, Effect.runPromiseWith(context)).then(finished);
        try {
          await Promise.resolve();
          expect(finished).not.toHaveBeenCalled();
        } finally {
          release.resolve();
          await cancelled;
        }
      });
      expect((yield* store.load(a))?.generation).toBe(2);
    })
  );
});
