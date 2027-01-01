/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { it } from '@effect/vitest';
import { fs, resetFs, setFs } from '@salesforce/core/fs';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { createFsFromVolume, Volume } from 'memfs';
import { Buffer } from 'node:buffer';
import { setImmediate } from 'node:timers/promises';
import * as vscode from 'vscode';
import { IndexedDBStorageService, IndexedDBStorageServiceLayer } from '../../../src/virtualFsProvider/indexedDbStorage';

const makeRequest = <T>(result: () => T, complete: () => void): IDBRequest<T> => {
  const request = {
    error: null,
    result: undefined as T,
    onerror: null as ((event: Event) => void) | null,
    onsuccess: null as ((event: Event) => void) | null
  };
  // The fake IndexedDB request delivers its callbacks on a native timer, independently of TestClock.
  // @effect-diagnostics-next-line globalTimers:off
  setTimeout(() => {
    request.result = result();
    request.onsuccess?.({ target: request } as unknown as Event);
    complete();
  }, 0);
  return request as unknown as IDBRequest<T>;
};

const installIndexedDb = (holdOpen = false) => {
  const requests: TestOpenRequest[] = [];
  const entries = new Map<IDBValidKey, unknown>();
  const db = {
    close: vi.fn(),
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const transaction = {
        abort: vi.fn(),
        error: null,
        onabort: null as ((event: Event) => void) | null,
        oncomplete: null as ((event: Event) => void) | null,
        onerror: null as ((event: Event) => void) | null,
        objectStore: () => store
      };
      const complete = (): void => transaction.oncomplete?.(new Event('complete'));
      const store = {
        delete: (key: IDBValidKey) =>
          makeRequest(() => {
            entries.delete(key);
          }, complete),
        get: (key: IDBValidKey) => makeRequest(() => entries.get(key), complete),
        getAll: () => makeRequest(() => [...entries.values()], complete),
        put: (value: unknown, key: IDBValidKey) =>
          makeRequest(() => {
            entries.set(key, value);
            return key;
          }, complete)
      } as unknown as IDBObjectStore;
      return transaction;
    }
  } as unknown as IDBDatabase;

  class TestOpenRequest {
    public readonly error = null;
    public readonly result = db;
    public onerror: ((event: Event) => void) | null = null;
    public onsuccess: ((event: Event) => void) | null = null;
    public onupgradeneeded: ((event: Event) => void) | null = null;

    constructor() {
      requests.push(this);
      if (!holdOpen) queueMicrotask(() => this.onsuccess?.({ target: this } as unknown as Event));
    }
  }

  const open = vi.fn(() => new TestOpenRequest());
  vi.stubGlobal('IDBOpenDBRequest', TestOpenRequest);
  vi.stubGlobal('indexedDB', { open });
  return {
    db,
    open,
    completeOpen: () => requests.forEach(request => request.onsuccess?.({ target: request } as unknown as Event))
  };
};

describe('IndexedDBStorageService', () => {
  beforeEach(() => {
    setFs(createFsFromVolume(new Volume()) as unknown as typeof fs);
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
      get: () => undefined
    } as unknown as vscode.WorkspaceConfiguration);
  });

  afterEach(() => {
    resetFs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.effect('round trips arbitrary binary file contents', ({ expect }) =>
    Effect.gen(function* () {
      installIndexedDb();
      const path = '/binary/data.bin';
      const bytes = Buffer.from([0, 255, 128, 1, 13, 10, 42, 0, 254]);
      fs.mkdirSync('/binary', { recursive: true });
      fs.writeFileSync(path, bytes);

      const storage = Context.get(yield* Layer.build(IndexedDBStorageServiceLayer), IndexedDBStorageService);
      yield* storage.saveFile(path);
      fs.unlinkSync(path);
      yield* storage.loadFile(path);
      expect([...fs.readFileSync(path)]).toEqual([...bytes]);
    })
  );

  it.effect('shares one database connection within the owner memo map and closes after the last owner', ({ expect }) =>
    Effect.gen(function* () {
      const { db, open } = installIndexedDb();
      const memoMap = yield* Layer.makeMemoMap;
      const scope = yield* Effect.scope;
      const firstScope = yield* Scope.fork(scope);
      const secondScope = yield* Scope.fork(scope);
      const first = Context.get(
        yield* Layer.buildWithMemoMap(IndexedDBStorageServiceLayer, memoMap, firstScope),
        IndexedDBStorageService
      );
      const second = Context.get(
        yield* Layer.buildWithMemoMap(IndexedDBStorageServiceLayer, memoMap, secondScope),
        IndexedDBStorageService
      );
      expect(first).toBe(second);
      expect(open).toHaveBeenCalledTimes(1);
      yield* Scope.close(firstScope, Exit.void);
      expect(db.close).not.toHaveBeenCalled();
      yield* Scope.close(secondScope, Exit.void);
      expect(db.close).toHaveBeenCalledTimes(1);
    })
  );

  it.effect(
    'joins an in-flight native open during startup cancellation, then closes the acquired connection',
    ({ expect }) =>
      Effect.gen(function* () {
        const { db, open, completeOpen } = installIndexedDb(true);
        let returned = false;
        const running = yield* Layer.build(IndexedDBStorageServiceLayer).pipe(
          Effect.scoped,
          Effect.onExit(() =>
            Effect.sync(() => {
              returned = true;
            })
          ),
          Effect.forkScoped({ startImmediately: true })
        );
        yield* Effect.gen(function* () {
          yield* Effect.promise(() => setImmediate());
          expect(open).toHaveBeenCalledTimes(1);
          yield* Fiber.interrupt(running).pipe(Effect.forkScoped({ startImmediately: true }));
          yield* Effect.promise(() => setImmediate());
          expect(returned).toBe(false);
        }).pipe(Effect.ensuring(Effect.sync(completeOpen)));
        const exit = yield* Fiber.await(running);
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) expect(exit.cause.reasons.some(reason => reason._tag === 'Interrupt')).toBe(true);
        expect(db.close).toHaveBeenCalledTimes(1);
      })
  );
});
