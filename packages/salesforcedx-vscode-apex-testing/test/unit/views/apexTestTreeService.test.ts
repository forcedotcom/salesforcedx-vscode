/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

let activeTestService: Partial<TestService> = { retrieveAllSuites: () => Promise.resolve([]) };

// discoverTests is a module-level Effect; the dedup tests count body runs via clearTree, so a
// trivially-succeeding discovery keeps the body cheap. The mock returns an Effect (consumed via yield*).
const mockDiscoverTests = vi.fn();
vi.mock('../../../src/testDiscovery/testDiscovery', async () => {
  const EffectLib = await vi.importActual<typeof Effect>('effect/Effect');
  return { discoverTests: () => mockDiscoverTests() ?? EffectLib.succeed({ classes: [] }) };
});

// getTestResultsFolder normally needs TargetOrgRef/WorkspaceService/FsService.createDirectory; the
// restore-apply test only cares about the dir-listing + apply loop, so return a fixed folder URI.
const mockGetTestResultsFolder = vi.fn();
vi.mock('../../../src/utils/pathHelpers', async () => {
  const EffectLib = await vi.importActual<typeof Effect>('effect/Effect');
  return { getTestResultsFolder: () => mockGetTestResultsFolder() ?? EffectLib.succeed({ toString: () => 'dir' }) };
});

// Break the import cycle apexTestTreeService -> extensionProvider (whose layer references
// ApexTestTreeServiceTag.layer at module-eval). The tests provide layers directly via Effect.provide, so
// the runtime accessor here is never used.
vi.mock('../../../src/services/extensionProvider', () => ({
  getApexTestingRuntime: vi.fn(),
  setAllServicesLayer: vi.fn()
}));

// Tree-mutation methods (incrementalUpdate/resolveSuiteChildren) read the org key inline via the Services
// TargetOrgRef seam (see mockServicesApi below), PackageResolutionService.resolve for placement, and the
// catalog resolver for document URIs. Controllable per test; defaults give a valid org + empty package/URI
// maps so addClassToTree exercises the namespace/package build path.
let mockOrgInfo: typeof DefaultOrgInfoSchema.Type = {
  orgId: '00D000000000001' as (typeof DefaultOrgInfoSchema.Type)['orgId'],
  username: 'user@example.com'
};
let mockClassNameToUri = new Map<string, URI>();
let resolvedCatalogReferences: readonly { type: string; fullName: string }[] = [];
import type { Mock as VitestMock } from 'vitest';
import type { TestService } from '@salesforce/apex-node';
import { TestResultSchema } from '@salesforce/apex-node/effect';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Stream from 'effect/Stream';
import * as Schema from 'effect/Schema';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Option from 'effect/Option';
import * as Ref from 'effect/Ref';
import * as References from 'effect/References';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import {
  ApexTestService,
  ConnectionService,
  type DefaultOrgInfoSchema,
  FsService,
  OrgMetadataCatalog,
  QueryService,
  SettingsService,
  TargetOrgRef,
  type QueryOptions,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import { nls } from '../../../src/messages';
import {
  ApexTestTreeService as ApexTestTreeServiceTag,
  type DiscoveryContext,
  type TreeMutationContext
} from '../../../src/views/apexTestTreeService';
import { PackageResolutionService } from '../../../src/testDiscovery/packageResolution';

// Controllable restore-previous-results value surfaced through the mock SettingsService (replaces the old
// vi.mock('../../../src/settings') target).
let restorePreviousResultsValue = false;
const mockGetValue = vi.fn((_section: string, key: string, defaultValue: unknown) =>
  Effect.succeed(key === 'restore-previous-results' ? restorePreviousResultsValue : defaultValue)
);
const mockSettingsService = {
  getValue: mockGetValue,
  getValueOrElse: mockGetValue,
  setValue: vi.fn(() => Effect.void)
};

// Connection is acquired via ConnectionService.getConnection() (static accessor). Controllable per test:
// default succeeds; failure/gating tests replace the impl. The returned connection is only fed to
// `new TestService(conn)`, which the module mock below intercepts.
let getConnectionImpl: () => Effect.Effect<unknown, unknown> = () => Effect.succeed({});
const mockConnectionService = { getConnection: () => getConnectionImpl() };
let queryImpl: () => Effect.Effect<unknown, unknown> = () => Effect.succeed({ totalSize: 0, records: [] });

// Minimal ambient services: discovery reaches getServicesApi; the no-classes path never touches FsService.
// SettingsService is yielded as an instance (yield* api.v2.services.SettingsService), so wrap in Effect.succeed.
// TargetOrgRef backs the inline getDefaultOrgInfo helper (yield* api.v2.services.TargetOrgRef() then
// SubscriptionRef.get). Build a fresh SubscriptionRef from the current mockOrgInfo per call so per-test
// mutations (mockOrgInfo = {} for the no-org path) take effect. Mirrors watchers/testDiscovery.test.ts.
const mockServicesApi = {
  v2: {
    services: {
      ApexTestService,
      SettingsService,
      ConnectionService,
      QueryService,
      OrgMetadataCatalog,
      TargetOrgRef,
      FsService
    }
  }
} as unknown as SalesforceVSCodeServicesApiV2;
const ExtensionProviderLayer = Layer.succeed(ExtensionProviderService, {
  getServicesApi: Effect.succeed(mockServicesApi)
} as unknown as ExtensionProviderService['Service']);

const defaultFsService = {
  readDirectory: () => Effect.succeed([]),
  readFile: () => Effect.succeed('{}'),
  stat: () => Effect.succeed({ mtime: 0 })
} as unknown as FsService['Service'];
const serviceLayers = (fsService: FsService['Service'] = defaultFsService) =>
  Layer.mergeAll(
    Layer.succeed(ApexTestService, {
      retrieveAllSuites: () => Effect.tryPromise(() => activeTestService.retrieveAllSuites!()),
      getTestsInSuite: (name: string) => Effect.tryPromise(() => activeTestService.getTestsInSuite!(name)),
      readTestResult: (uri: URI) =>
        fsService
          .readFile(uri)
          .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(TestResultSchema))))
    } as unknown as ApexTestService['Service']),
    Layer.succeed(SettingsService, mockSettingsService as unknown as SettingsService['Service']),
    Layer.succeed(ConnectionService, mockConnectionService as unknown as ConnectionService['Service']),
    Layer.succeed(QueryService, {
      query: <S extends Schema.ConstraintDecoder<unknown, never>>(_options: QueryOptions, recordSchema: S) =>
        queryImpl().pipe(
          Effect.flatMap(
            Schema.decodeUnknownEffect(Schema.Struct({ totalSize: Schema.Number, records: Schema.Array(recordSchema) }))
          ),
          Effect.map(page => ({ totalSize: page.totalSize, records: Stream.fromIterable(page.records ?? []) }))
        )
    } as unknown as QueryService['Service']),
    Layer.succeed(OrgMetadataCatalog, {
      resolveComponents: (references: readonly { type: string; fullName: string }[]) => {
        resolvedCatalogReferences = references;
        if (!mockOrgInfo.orgId) return Effect.fail(new Error('No default org'));
        return Effect.succeed(
          references.map(reference => {
            const baseName = reference.fullName.split('__').at(-1) ?? reference.fullName;
            const workspaceUri = mockClassNameToUri.get(baseName);
            const orgUri = URI.parse(`sf-org-metadata:/orgs/${mockOrgInfo.orgId}/ApexClass/${reference.fullName}.cls`);
            return {
              reference,
              presence: workspaceUri ? 'both' : 'org',
              preferredUri: workspaceUri ?? orgUri,
              orgUri,
              workspaceUri
            };
          })
        );
      }
    } as unknown as OrgMetadataCatalog['Service']),
    Layer.effect(TargetOrgRef, SubscriptionRef.make(mockOrgInfo)),
    Layer.succeed(FsService, fsService),
    Layer.succeed(PackageResolutionService, {
      resolve: () => Effect.succeed(new Map())
    } as unknown as PackageResolutionService['Service'])
  );

// Each runtime gets fresh V4 Refs and a fresh org snapshot. Keep the provider available ambiently because
// service methods fetch api.v2 services at invocation time.
const baseLayer = () => Layer.mergeAll(ApexTestTreeServiceTag.layer, ExtensionProviderLayer, serviceLayers());

const layerWithFsService = (fsService: unknown) => {
  const providerAndServices = Layer.mergeAll(
    ExtensionProviderLayer,
    serviceLayers(fsService as unknown as FsService['Service'])
  );
  return Layer.mergeAll(Layer.provide(ApexTestTreeServiceTag.layer, providerAndServices), providerAndServices);
};

const run = <A, E, R>(effect: Effect.Effect<A, E, ApexTestTreeServiceTag | R>) =>
  Effect.runPromise(Effect.scoped(Effect.provide(effect as Effect.Effect<A, E, ApexTestTreeServiceTag>, baseLayer())));

const treeService = {
  getClassItems: () => ApexTestTreeServiceTag.use(service => service.getClassItems()),
  getMethodItems: () => ApexTestTreeServiceTag.use(service => service.getMethodItems()),
  getSuiteItems: () => ApexTestTreeServiceTag.use(service => service.getSuiteItems()),
  getClassToParentItem: () => ApexTestTreeServiceTag.use(service => service.getClassToParentItem()),
  getSuiteToClasses: () => ApexTestTreeServiceTag.use(service => service.getSuiteToClasses()),
  reset: () => ApexTestTreeServiceTag.use(service => service.reset()),
  discover: (context: DiscoveryContext) => ApexTestTreeServiceTag.use(service => service.discover(context)),
  restorePreviousResults: (context: DiscoveryContext) =>
    ApexTestTreeServiceTag.use(service => service.restorePreviousResults(context)),
  incrementalUpdate: (context: TreeMutationContext, changes: Map<string, string>, included: boolean) =>
    ApexTestTreeServiceTag.use(service => service.incrementalUpdate(context, changes, included)),
  resolveSuiteChildren: (context: TreeMutationContext, suite: vscode.TestItem) =>
    ApexTestTreeServiceTag.use(service => service.resolveSuiteChildren(context, suite))
};

const fakeTestItem = (id: string): vscode.TestItem => ({ id, label: id }) as unknown as vscode.TestItem;

// A TestItem whose children collection is a live Map (add/delete/replace/forEach/size), so the moved
// tree-mutation methods (addClassToTree/diffClassMethods/removeClassFromTree) can be exercised end-to-end.
const richTestItem = (id: string, label = id, uri?: URI): vscode.TestItem => {
  const kids = new Map<string, vscode.TestItem>();
  const children = {
    add: (item: vscode.TestItem) => kids.set(item.id, item),
    delete: (childId: string) => kids.delete(childId),
    replace: (items: vscode.TestItem[]) => {
      kids.clear();
      items.forEach(i => kids.set(i.id, i));
    },
    forEach: (cb: (item: vscode.TestItem) => void) => kids.forEach(cb),
    get size() {
      return kids.size;
    },
    // Real TestItemCollection is Iterable<[id, TestItem]> (vscode.d.ts)
    [Symbol.iterator]: () => kids.entries()
  } as unknown as vscode.TestItemCollection;
  return { id, label, uri, tags: undefined, children } as unknown as vscode.TestItem;
};

// TreeMutationContext whose controller.items is a live Map-backed collection + createTestItem builds
// richTestItems. invalidateTestResults is a spy so callers can assert it fired.
const makeMutationContext = (overrides: Partial<TreeMutationContext> = {}) => {
  const topItems = new Map<string, vscode.TestItem>();
  const invalidateTestResults = vi.fn();
  const controller = {
    items: {
      add: (item: vscode.TestItem) => topItems.set(item.id, item),
      delete: (id: string) => topItems.delete(id),
      forEach: (cb: (item: vscode.TestItem) => void) => topItems.forEach(cb),
      get size() {
        return topItems.size;
      }
    },
    createTestItem: (id: string, label: string, uri?: URI) => richTestItem(id, label, uri),
    invalidateTestResults
  } as unknown as vscode.TestController;
  const ctx: TreeMutationContext = {
    controller,
    suiteTag: undefined,
    orgOnlyTag: undefined,
    inWorkspaceTag: undefined,
    staleTag: { id: 'stale' } as vscode.TestTag,
    ...overrides
  };
  return { ctx, invalidateTestResults, topItems };
};

const toolingClass = (
  name: string,
  methods: string[],
  id = `01p_${name}`,
  namespacePrefix: Option.Option<string> = Option.none()
): unknown => ({
  id: Option.some(id),
  name,
  namespacePrefix,
  testMethods: methods.map((m, i) => ({ name: m, line: i + 1, column: 0 }))
});

// A controllable DiscoveryContext. Connection/TestService are no longer threaded in — discovery acquires
// them via the mock ConnectionService + the mocked TestService constructor. clearTree count proves how many
// times the discovery body actually ran.
const makeContext = (overrides: Partial<DiscoveryContext> = {}): DiscoveryContext => {
  const controller = {
    items: { add: vi.fn(), replace: vi.fn() },
    createTestItem: vi.fn((id: string) => fakeTestItem(id)),
    invalidateTestResults: vi.fn()
  } as unknown as vscode.TestController;
  return {
    controller,
    suiteTag: undefined,
    orgOnlyTag: undefined,
    inWorkspaceTag: undefined,
    sessionStartTime: Date.now(),
    clearTree: vi.fn(),
    updateTestResults: () => Promise.resolve(),
    staleTag: undefined,
    ...overrides
  };
};

describe('ApexTestTreeService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDiscoverTests.mockReturnValue(undefined);
    restorePreviousResultsValue = false;
    getConnectionImpl = () => Effect.succeed({});
    queryImpl = () => Effect.succeed({ totalSize: 0, records: [] });
    activeTestService = { retrieveAllSuites: () => Promise.resolve([]) };
    mockOrgInfo = { orgId: 'org123' as (typeof DefaultOrgInfoSchema.Type)['orgId'], username: 'user@example.com' };
    mockClassNameToUri = new Map<string, URI>();
    resolvedCatalogReferences = [];
  });

  describe('reset', () => {
    it('clears all tree maps in place (stable object identity for shared holders)', async () => {
      await run(
        Effect.gen(function* () {
          const before = yield* treeService.getClassItems();
          before.set('A', fakeTestItem('class:A'));
          yield* treeService.reset();
          const after = yield* treeService.getClassItems();
          // same Map object (identity preserved) and emptied
          expect(after).toBe(before);
          expect(after.size).toBe(0);
        })
      );
    });
  });

  // getter live-Ref behavior is already exercised by the reset test (mutate via getX, assert identity).

  describe('discover dedup', () => {
    it('runs the body once when two callers overlap; the second awaits the same in-flight run', async () => {
      // clearTree runs exactly once per discovery body, so it is the precise body-run counter.
      const clearTree = vi.fn();
      const gate = await Effect.runPromise(Deferred.make<void>());
      // Hold the first body open (at the up-front getConnection) until released, so the second discover
      // arrives mid-flight and awaits the same in-flight Deferred.
      getConnectionImpl = () => Deferred.await(gate).pipe(Effect.as({}));
      const ctx = makeContext({ clearTree });

      await run(
        Effect.gen(function* () {
          const first = yield* Effect.forkChild(treeService.discover(ctx));
          // Yield so the first fiber installs the in-flight Deferred before the second reads it.
          yield* Effect.yieldNow;
          const second = yield* Effect.forkChild(treeService.discover(ctx));
          yield* Effect.yieldNow;
          yield* Deferred.succeed(gate, undefined);
          yield* Fiber.join(first);
          yield* Fiber.join(second);
        })
      );

      expect(clearTree).toHaveBeenCalledTimes(1);
    });

    it('re-runs on a subsequent discover (single-shot, not memoized)', async () => {
      const clearTree = vi.fn();
      const ctx = makeContext({ clearTree });
      await run(
        Effect.gen(function* () {
          yield* treeService.discover(ctx);
          yield* treeService.discover(ctx);
        })
      );
      expect(clearTree).toHaveBeenCalledTimes(2);
    });
  });

  describe('discover failure notification', () => {
    it('shows an error message when discovery fails with a generic message', async () => {
      // The up-front getConnection failure is mapped to DiscoveryError and surfaced.
      getConnectionImpl = () => Effect.fail(new Error('boom: connection failed'));
      const ctx = makeContext({ clearTree: vi.fn() });
      await run(treeService.discover(ctx));
      expect(vscode.window.showErrorMessage).toHaveBeenCalledWith('boom: connection failed');
      expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    });

    it('writes the suite parent before discoverTests resolves and keeps it when discovery fails', async () => {
      const suitesStarted = await Effect.runPromise(Deferred.make<void>());
      const discoveryStarted = await Effect.runPromise(Deferred.make<void>());
      const releaseSuites = await Effect.runPromise(Deferred.make<void>());
      const releaseDiscovery = await Effect.runPromise(Deferred.make<void>());
      const parentAdded = Promise.withResolvers<void>();
      const topItems = new Map<string, vscode.TestItem>();
      const clearTree = vi.fn();
      const ctx = makeContext({
        clearTree,
        controller: {
          items: {
            add: (item: vscode.TestItem) => {
              topItems.set(item.id, item);
              parentAdded.resolve();
            },
            replace: vi.fn()
          },
          createTestItem: (id: string, label: string) => richTestItem(id, label),
          invalidateTestResults: vi.fn()
        } as unknown as vscode.TestController
      });
      activeTestService = {
        retrieveAllSuites: () =>
          Effect.runPromise(
            Deferred.succeed(suitesStarted, undefined).pipe(
              Effect.andThen(Deferred.await(discoveryStarted)),
              Effect.andThen(Deferred.await(releaseSuites)),
              Effect.as([{ id: '1', TestSuiteName: 'MySuite' }])
            )
          )
      };
      mockDiscoverTests.mockReturnValue(
        Deferred.succeed(discoveryStarted, undefined).pipe(
          Effect.andThen(Deferred.await(suitesStarted)),
          Effect.andThen(Deferred.await(releaseDiscovery)),
          Effect.flatMap(() => Effect.fail(new Error('discovery failed')))
        )
      );

      await run(
        Effect.gen(function* () {
          const discovery = yield* Effect.forkChild(treeService.discover(ctx));
          yield* Effect.yieldNow;
          yield* Deferred.await(suitesStarted);
          yield* Deferred.await(discoveryStarted);
          expect(clearTree).toHaveBeenCalledTimes(1);
          yield* Deferred.succeed(releaseSuites, undefined);
          yield* Effect.promise(() => parentAdded.promise);
          expect(topItems.has('apex-test-suites-parent')).toBe(true);
          yield* Deferred.succeed(releaseDiscovery, undefined);
          yield* Fiber.join(discovery);
        })
      );

      expect(topItems.has('apex-test-suites-parent')).toBe(true);
      expect(vscode.window.showErrorMessage).toHaveBeenCalled();
    });

    it('shows a warning (not error) when discovery fails with the partial-discovery message', async () => {
      // toUserFriendlyApexTestError maps a 431 message to apex_test_discovery_partial_warning.
      getConnectionImpl = () => Effect.fail(new Error('431 Request Header Fields Too Large'));
      const ctx = makeContext();
      await run(treeService.discover(ctx));
      expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
        nls.localize('apex_test_discovery_partial_warning')
      );
      expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    });
  });

  describe('restorePreviousResults test-and-set', () => {
    // restore-previous-results is read via SettingsService.getValue at the top of the body; count those
    // reads to prove how many times the body actually ran past the guard.
    const bodyEntries = () => mockGetValue.mock.calls.filter(([, key]) => key === 'restore-previous-results').length;

    it('only one of two concurrent restores proceeds past the isRestoringResults guard', async () => {
      // restore-previous-results is false, so a proceeding restore short-circuits right after the guard.
      // We observe the guard directly: a second concurrent call sees the flag set.
      restorePreviousResultsValue = false;
      const ctx = makeContext();

      await run(
        Effect.gen(function* () {
          // Pre-set the in-flight flag to simulate an active restore; the second call must skip.
          const svc = yield* ApexTestTreeServiceTag;
          yield* Ref.set(svc.isRestoringResults, true);
          yield* treeService.restorePreviousResults(ctx);
        })
      );

      // Guard short-circuited: the body (restore-previous-results read) was never reached.
      expect(bodyEntries()).toBe(0);
    });

    it('proceeds and resets the flag when no restore is in flight', async () => {
      restorePreviousResultsValue = false;
      const ctx = makeContext();

      await run(
        Effect.gen(function* () {
          yield* treeService.restorePreviousResults(ctx);
          const svc = yield* ApexTestTreeServiceTag;
          // Flag reset in ensuring after the (short-circuited) body.
          expect(yield* Ref.get(svc.isRestoringResults)).toBe(false);
        })
      );

      expect(bodyEntries()).toBe(1);
    });
  });

  describe('restore apply-loop per-item failure', () => {
    // Three result files, increasing mtime (so oldest-first apply order is u1, u2, u3). updateTestResults
    // rejects on the 2nd URI. Asserts the surfaced RestoreResultsError.uri is that 2nd URI (per-item catch,
    // not one outer bucket) and that concurrency:1 stopped before applying the 3rd (ordering preserved).
    const fakeUri = (path: string): URI => ({ path, toString: () => path }) as unknown as URI;
    const u1 = fakeUri('/r/test-result-1.json');
    const u2 = fakeUri('/r/test-result-2.json');
    const u3 = fakeUri('/r/test-result-3.json');

    it('surfaces the offending URI and preserves oldest-first ordering', async () => {
      restorePreviousResultsValue = true;
      mockGetTestResultsFolder.mockReturnValue(Effect.succeed(fakeUri('/r')));

      // Recent mtimes (within RESULT_MAX_AGE_MS of now), increasing so oldest-first apply order is u1,u2,u3.
      const now = Date.now();
      const mtimes = new Map<string, number>([
        [u1.path, now - 3000],
        [u2.path, now - 2000],
        [u3.path, now - 1000]
      ]);
      const fsService = {
        readDirectory: () => Effect.succeed([u1, u2, u3]),
        stat: (uri: URI) => Effect.succeed({ mtime: mtimes.get(uri.path)! }),
        // getMethodIdsFromResultFile (moved into the tree svc) now reads the result file directly; empty
        // tests => empty method-id set, matching the removed getMethodIdsFromResultFile callback stub.
        readFile: () => Effect.succeed('{"tests":[]}')
      };
      const layerWithFs = layerWithFsService(fsService);

      const applied: string[] = [];
      const ctx = makeContext({
        sessionStartTime: 0,
        updateTestResults: (uri: URI) => {
          applied.push(uri.path);
          return uri.path === u2.path ? Promise.reject(new Error('apply failed')) : Promise.resolve();
        }
      });

      // Capture the logWarning that the restore recover emits, to read RestoreResultsError.uri.
      const logged: Array<{ message: unknown; annotations: Readonly<Record<string, unknown>> }> = [];
      const captureLogger = Logger.make(options => {
        logged.push({ message: options.message, annotations: options.fiber.getRef(References.CurrentLogAnnotations) });
      });

      // R carries WorkspaceService | FsService from the restore body's ambient api.v2.services reads; the
      // mocked api satisfies them at runtime, so narrow R to what layerWithFs provides (matches `run`).
      await Effect.runPromise(
        Effect.provide(
          treeService.restorePreviousResults(ctx).pipe(Effect.provide(Logger.layer([captureLogger]))) as Effect.Effect<
            void,
            never,
            ApexTestTreeServiceTag
          >,
          layerWithFs
        )
      );

      // u1 applied, u2 attempted (rejects), u3 NOT reached -> concurrency:1 sequential ordering.
      expect(applied).toEqual([u1.path, u2.path]);
      // Per-item RestoreResultsError carries the offending URI, not an opaque bucket.
      expect(logged.some(l => l.annotations.uri === u2.path)).toBe(true);
    });
  });

  describe('incrementalUpdate diff', () => {
    // addClassToTree + persistDiscoveredClasses both acquire a connection and run tooling.query; provide one.
    const withTooling = () => {
      getConnectionImpl = () => Effect.succeed({ tooling: { query: () => Promise.resolve({ records: [] }) } });
    };

    it('adds a newly-created class under its namespace/package node', async () => {
      withTooling();
      const retrieveAllSuites = vi.fn(() => Promise.resolve([]));
      activeTestService = { retrieveAllSuites };
      const { ctx, topItems } = makeMutationContext();
      mockDiscoverTests.mockReturnValue(Effect.succeed({ classes: [toolingClass('NewClass', ['t1'])] }));

      await run(
        Effect.gen(function* () {
          yield* treeService.incrementalUpdate(ctx, new Map([['NewClass', 'created']]), false);
          const classItems = yield* treeService.getClassItems();
          expect(classItems.has('NewClass')).toBe(true);
        })
      );
      // A namespace node was created under controller.items for the added class.
      expect(topItems.size).toBeGreaterThan(0);
      expect(retrieveAllSuites).not.toHaveBeenCalled();
    });

    it('uses canonical SDR names when resolving namespaced classes through the catalog', async () => {
      withTooling();
      const { ctx } = makeMutationContext();
      mockDiscoverTests.mockReturnValue(
        Effect.succeed({ classes: [toolingClass('NamespacedTest', ['t1'], '01p_ns', Option.some('pkg'))] })
      );

      await run(treeService.incrementalUpdate(ctx, new Map([['pkg.NamespacedTest', 'created']]), false));

      expect(resolvedCatalogReferences).toEqual([{ type: 'ApexClass', fullName: 'pkg__NamespacedTest' }]);
    });

    it('replaces an org-only class when download creates its local source', async () => {
      withTooling();
      const localUri = URI.file('/workspace/classes/FooTest.cls');
      mockClassNameToUri.set('FooTest', localUri);
      const inWorkspaceTag = { id: 'in-workspace' } as vscode.TestTag;
      const { ctx, topItems } = makeMutationContext({ inWorkspaceTag });
      const namespaceItem = richTestItem('namespace:local', '(Local Namespace)');
      const packageItem = richTestItem('package:local:unpackaged', '(Unpackaged Metadata)');
      const orgOnlyClass = richTestItem(
        'class:FooTest',
        'FooTest',
        URI.parse('sf-org-metadata:/orgs/org123/ApexClass/FooTest.cls')
      );
      orgOnlyClass.children.add(richTestItem('method:FooTest.testNothing', 'testNothing', orgOnlyClass.uri));
      packageItem.children.add(orgOnlyClass);
      namespaceItem.children.add(packageItem);
      ctx.controller.items.add(namespaceItem);
      mockDiscoverTests.mockReturnValue(Effect.succeed({ classes: [toolingClass('FooTest', ['testNothing'])] }));

      await run(
        Effect.gen(function* () {
          const classItems = yield* treeService.getClassItems();
          const methodItems = yield* treeService.getMethodItems();
          const classToParent = yield* treeService.getClassToParentItem();
          classItems.set('FooTest', orgOnlyClass);
          methodItems.set('FooTest.testNothing', [...orgOnlyClass.children][0][1]);
          classToParent.set('FooTest', packageItem);

          yield* treeService.incrementalUpdate(ctx, new Map([['FooTest', 'created']]), false);

          const replacement = classItems.get('FooTest');
          expect(replacement).not.toBe(orgOnlyClass);
          expect(replacement?.uri).toBe(localUri);
          expect(replacement?.tags).toEqual([inWorkspaceTag]);
          expect(methodItems.get('FooTest.testNothing')?.uri).toBe(localUri);
        })
      );

      const namespaces = [...topItems.values()];
      expect(namespaces).toHaveLength(1);
      const packages = [...namespaces[0].children].map(([, item]) => item);
      expect(packages).toHaveLength(1);
      expect(packages[0].id).toBe('package:local:unpackaged');
      expect(packages[0].label).toBe('(Unpackaged Metadata)');
      expect([...packages[0].children]).toHaveLength(1);
    });

    it('replaces a local class with an org-only class when its workspace source is deleted', async () => {
      withTooling();
      const localUri = URI.file('/workspace/classes/FooTest.cls');
      const remoteUri = URI.parse('sf-org-metadata:/orgs/org123/ApexClass/FooTest.cls');
      const orgOnlyTag = { id: 'org-only' } as vscode.TestTag;
      const inWorkspaceTag = { id: 'in-workspace' } as vscode.TestTag;
      const { ctx } = makeMutationContext({ inWorkspaceTag, orgOnlyTag });
      const namespaceItem = richTestItem('namespace:local', '(Local Namespace)');
      const packageItem = richTestItem('package:local:unpackaged', '(Unpackaged Metadata)');
      const localClass = richTestItem('class:FooTest', 'FooTest', localUri);
      localClass.tags = [inWorkspaceTag];
      const localMethod = richTestItem('method:FooTest.testNothing', 'testNothing', localUri);
      localMethod.tags = [inWorkspaceTag];
      localClass.children.add(localMethod);
      packageItem.children.add(localClass);
      namespaceItem.children.add(packageItem);
      ctx.controller.items.add(namespaceItem);
      mockDiscoverTests.mockReturnValue(Effect.succeed({ classes: [toolingClass('FooTest', ['testNothing'])] }));

      await run(
        Effect.gen(function* () {
          const classItems = yield* treeService.getClassItems();
          const methodItems = yield* treeService.getMethodItems();
          const classToParent = yield* treeService.getClassToParentItem();
          classItems.set('FooTest', localClass);
          methodItems.set('FooTest.testNothing', localMethod);
          classToParent.set('FooTest', packageItem);

          yield* treeService.incrementalUpdate(ctx, new Map([['FooTest', 'workspacePresence']]), false);

          const replacement = classItems.get('FooTest');
          expect(replacement).not.toBe(localClass);
          expect(replacement?.uri).toEqual(remoteUri);
          expect(replacement?.tags).toEqual([orgOnlyTag]);
          expect(methodItems.get('FooTest.testNothing')?.uri).toEqual(remoteUri);
          expect(methodItems.get('FooTest.testNothing')?.tags).toEqual([orgOnlyTag]);
        })
      );
    });

    it('diffs a changed class using discovery positions', async () => {
      withTooling();
      const { ctx, invalidateTestResults } = makeMutationContext();
      // Seed an existing class with one retained and one removed method.
      const existingClass = richTestItem('class:MyClass', 'MyClass');
      const retainedMethod = richTestItem('method:MyClass.retained', 'retained');
      existingClass.children.add(retainedMethod);
      existingClass.children.add(richTestItem('method:MyClass.old', 'old'));
      mockDiscoverTests.mockReturnValue(
        Effect.succeed({
          classes: [
            {
              id: Option.some('01p_MyClass'),
              name: 'MyClass',
              namespacePrefix: Option.none(),
              testMethods: [
                { name: 'fresh', line: 20, column: 6 },
                { name: 'retained', line: 10, column: 3 }
              ]
            }
          ]
        })
      );

      await run(
        Effect.gen(function* () {
          const classItems = yield* treeService.getClassItems();
          classItems.set('MyClass', existingClass);
          const methodItems = yield* treeService.getMethodItems();
          methodItems.set('method:MyClass.retained', retainedMethod);
          methodItems.set('method:MyClass.old', richTestItem('method:MyClass.old', 'old'));

          yield* treeService.incrementalUpdate(ctx, new Map([['MyClass', 'changed']]), false);

          expect(methodItems.has('method:MyClass.old')).toBe(false);
          expect(methodItems.has('method:MyClass.fresh')).toBe(true);
          expect(retainedMethod.range?.start).toEqual(new vscode.Position(9, 2));
          expect(methodItems.get('method:MyClass.fresh')?.range?.start).toEqual(new vscode.Position(19, 5));
          expect([...existingClass.children].map(([, item]) => item.label)).toEqual(['retained', 'fresh']);
        })
      );
      expect(invalidateTestResults).toHaveBeenCalledWith(existingClass);
    });

    it('removes a deleted class and prunes empty ancestor nodes', async () => {
      const { ctx, topItems } = makeMutationContext();
      // Namespace > package > class tree; deleting the class should prune package + namespace.
      const namespaceItem = richTestItem('ns:default', 'default');
      const packageItem = richTestItem('default/pkg', 'pkg');
      const classItem = richTestItem('class:Doomed', 'Doomed');
      packageItem.children.add(classItem);
      namespaceItem.children.add(packageItem);
      ctx.controller.items.add(namespaceItem);

      await run(
        Effect.gen(function* () {
          const classItems = yield* treeService.getClassItems();
          classItems.set('Doomed', classItem);
          const classToParent = yield* treeService.getClassToParentItem();
          classToParent.set('Doomed', packageItem);

          yield* treeService.incrementalUpdate(ctx, new Map([['Doomed', 'deleted']]), false);

          expect(classItems.has('Doomed')).toBe(false);
        })
      );
      // Package emptied -> namespace emptied -> namespace pruned from controller.items.
      expect(topItems.size).toBe(0);
    });

    it('skips the diff when there is no default org', async () => {
      mockOrgInfo = {};
      const { ctx } = makeMutationContext();
      mockDiscoverTests.mockReturnValue(Effect.succeed({ classes: [toolingClass('NewClass', ['t1'])] }));

      await run(
        Effect.gen(function* () {
          yield* treeService.incrementalUpdate(ctx, new Map([['NewClass', 'created']]), false);
          const classItems = yield* treeService.getClassItems();
          expect(classItems.has('NewClass')).toBe(false);
        })
      );
    });

    it('removes the suite parent and clears state when includesSuiteChange is true', async () => {
      // Default activeTestService returns no suites, so the suite parent is not re-added.
      const { ctx, topItems } = makeMutationContext();
      const suiteParent = richTestItem('apex-test-suites-parent', 'Apex Test Suites');
      const suiteItem = richTestItem('suite:MySuite', 'MySuite');
      suiteItem.children.add(richTestItem('suiteClass:MySuite:A', 'A'));
      suiteParent.children.add(suiteItem);
      topItems.set('apex-test-suites-parent', suiteParent);

      await run(
        Effect.gen(function* () {
          const suiteItems = yield* treeService.getSuiteItems();
          suiteItems.set('MySuite', suiteItem);
          yield* treeService.incrementalUpdate(ctx, new Map([['X', 'deleted']]), true);
          // Suite parent removed from controller and suiteItems Ref cleared.
          expect(topItems.has('apex-test-suites-parent')).toBe(false);
          const updatedSuiteItems = yield* treeService.getSuiteItems();
          expect(updatedSuiteItems.size).toBe(0);
        })
      );
      expect(mockDiscoverTests).not.toHaveBeenCalled();
    });

    it('overlaps retrieveAllSuites and discoverTests when a class change and a suite change are both present', async () => {
      withTooling();
      const suitesStarted = await Effect.runPromise(Deferred.make<void>());
      const discoveryStarted = await Effect.runPromise(Deferred.make<void>());
      const releaseSuites = await Effect.runPromise(Deferred.make<void>());
      const releaseDiscovery = await Effect.runPromise(Deferred.make<void>());
      const { ctx, topItems } = makeMutationContext();
      const added: string[] = [];
      const add = ctx.controller.items.add.bind(ctx.controller.items);
      ctx.controller.items.add = (item: vscode.TestItem) => {
        added.push(item.id);
        add(item);
      };
      activeTestService = {
        retrieveAllSuites: () =>
          Effect.runPromise(
            Deferred.succeed(suitesStarted, undefined).pipe(
              Effect.andThen(Deferred.await(discoveryStarted)),
              Effect.andThen(Deferred.await(releaseSuites)),
              Effect.as([{ id: '1', TestSuiteName: 'MySuite' }])
            )
          )
      };
      mockDiscoverTests.mockReturnValue(
        Deferred.succeed(discoveryStarted, undefined).pipe(
          Effect.andThen(Deferred.await(suitesStarted)),
          Effect.andThen(Deferred.await(releaseDiscovery)),
          Effect.as({ classes: [toolingClass('NewClass', ['t1'])] })
        )
      );

      await run(
        Effect.gen(function* () {
          const update = yield* Effect.forkChild(
            treeService.incrementalUpdate(ctx, new Map([['NewClass', 'created']]), true)
          );
          yield* Effect.yieldNow;
          yield* Deferred.await(suitesStarted);
          yield* Deferred.await(discoveryStarted);
          yield* Deferred.succeed(releaseSuites, undefined);
          yield* Deferred.succeed(releaseDiscovery, undefined);
          yield* Fiber.join(update);
          const classItems = yield* treeService.getClassItems();
          expect(classItems.has('NewClass')).toBe(true);
        })
      );

      const suiteIndex = added.indexOf('apex-test-suites-parent');
      expect(suiteIndex).toBeGreaterThan(0);
      expect(topItems.has('apex-test-suites-parent')).toBe(true);
    });

    it('keeps the suite parent when discoverTests fails and a suite change is included', async () => {
      const { ctx, topItems } = makeMutationContext();
      const suiteParent = richTestItem('apex-test-suites-parent', 'Apex Test Suites');
      topItems.set('apex-test-suites-parent', suiteParent);
      mockDiscoverTests.mockReturnValue(Effect.fail(new Error('discovery failed')));
      activeTestService = {
        retrieveAllSuites: () => Promise.resolve([{ id: '1', TestSuiteName: 'MySuite' }])
      };

      await run(
        Effect.gen(function* () {
          yield* treeService.incrementalUpdate(ctx, new Map([['NewClass', 'created']]), true);
        })
      );

      expect(topItems.get('apex-test-suites-parent')).toBe(suiteParent);
    });
  });

  describe('resolveSuiteChildren + suiteToClasses Ref', () => {
    it('records the suite→classes mapping and adds placeholder child items', async () => {
      activeTestService = {
        retrieveAllSuites: () => Promise.resolve([]),
        getTestsInSuite: () => Promise.resolve([{ ApexClassId: '01pAAA' }])
      };
      queryImpl = () => Effect.succeed({ totalSize: 1, records: [{ Name: 'Member', NamespacePrefix: null }] });
      const { ctx } = makeMutationContext();
      const suiteItem = richTestItem('suite:MySuite', 'MySuite');

      await run(
        Effect.gen(function* () {
          yield* treeService.resolveSuiteChildren(ctx, suiteItem);
          const suiteToClasses = yield* treeService.getSuiteToClasses();
          expect([...(suiteToClasses.get('MySuite') ?? [])]).toEqual(['Member']);
        })
      );
      // One placeholder child added under the suite for the member class.
      expect(suiteItem.children.size).toBe(1);
    });

    it('fails with ResolveSuiteChildrenError when the tooling query throws', async () => {
      activeTestService = {
        retrieveAllSuites: () => Promise.resolve([]),
        getTestsInSuite: () => Promise.reject(new Error('suite query boom'))
      };
      const { ctx } = makeMutationContext();
      const suiteItem = richTestItem('suite:MySuite', 'MySuite');

      const exit = await Effect.runPromiseExit(
        Effect.provide(
          treeService.resolveSuiteChildren(ctx, suiteItem) as Effect.Effect<void, unknown, ApexTestTreeServiceTag>,
          baseLayer()
        )
      );
      expect(exit._tag).toBe('Failure');
    });

    it('reset clears the suiteToClasses Ref (live map, stable identity)', async () => {
      await run(
        Effect.gen(function* () {
          // getSuiteToClasses returns the live Ref-backed Map; mutate it, then assert reset empties it in place.
          const suiteToClasses = yield* treeService.getSuiteToClasses();
          suiteToClasses.set('S', new Set(['C']));
          yield* treeService.reset();
          const after = yield* treeService.getSuiteToClasses();
          expect(after).toBe(suiteToClasses);
          expect(after.size).toBe(0);
        })
      );
    });

    it('fresh layer isolates the suiteToClasses Ref across runs', async () => {
      await run(
        Effect.gen(function* () {
          const map = yield* treeService.getSuiteToClasses();
          map.set('LEAK', new Set(['x']));
        })
      );
      // A second run() builds a fresh service instance (fresh Refs), so the prior mutation must not leak.
      await run(
        Effect.gen(function* () {
          const map = yield* treeService.getSuiteToClasses();
          expect(map.has('LEAK')).toBe(false);
        })
      );
    });
  });

  describe('getMethodIdsFromResultFile (via restore scan)', () => {
    it('parses Class.method ids from the result JSON and marks them stale', async () => {
      restorePreviousResultsValue = true;
      const now = Date.now();
      const u = { path: '/r/test-result.json', toString: () => '/r/test-result.json' } as unknown as URI;
      mockGetTestResultsFolder.mockReturnValue(Effect.succeed({ toString: () => 'dir' } as unknown as URI));
      const resultJson = JSON.stringify({ tests: [{ apexClass: { fullName: 'MyClass' }, methodName: 'testA' }] });
      const fsService = {
        readDirectory: () => Effect.succeed([u]),
        stat: () => Effect.succeed({ mtime: now - 1000 }),
        readFile: () => Effect.succeed(resultJson)
      };
      const layerWithFs = layerWithFsService(fsService);

      // Full restore reaches the "results restored" notification; give it a resolvable stub.
      (vscode.window.showInformationMessage as VitestMock) = vi.fn().mockResolvedValue(undefined);

      // sessionStartTime after the file mtime => the parsed method is treated as pre-session (stale).
      const applied: string[] = [];
      const ctx = makeContext({
        sessionStartTime: now,
        updateTestResults: (uri: URI) => {
          applied.push(uri.path);
          return Promise.resolve();
        }
      });

      await Effect.runPromise(
        Effect.provide(
          treeService.restorePreviousResults(ctx) as Effect.Effect<void, never, ApexTestTreeServiceTag>,
          layerWithFs
        )
      );
      // The result file was scanned + applied (its parsed method ids drove the stale/session partition).
      expect(applied).toEqual([u.path]);
    });

    it.each([
      ['malformed JSON', '{ this is not: valid json'],
      ['JSON with an invalid TestResult shape', '{"tests":[],"summary":{"testsRan":0}}']
    ])('recovers %s to an empty id set instead of failing the restore', async (_case, content) => {
      restorePreviousResultsValue = true;
      const now = Date.now();
      const u = { path: '/r/test-result.json', toString: () => '/r/test-result.json' } as unknown as URI;
      mockGetTestResultsFolder.mockReturnValue(Effect.succeed({ toString: () => 'dir' } as unknown as URI));
      const fsService = {
        readDirectory: () => Effect.succeed([u]),
        stat: () => Effect.succeed({ mtime: now - 1000 }),
        readFile: () => Effect.succeed(content)
      };
      const layerWithFs = layerWithFsService(fsService);

      (vscode.window.showInformationMessage as VitestMock) = vi.fn().mockResolvedValue(undefined);

      const applied: string[] = [];
      const ctx = makeContext({
        sessionStartTime: now,
        updateTestResults: (uri: URI) => {
          applied.push(uri.path);
          return Promise.resolve();
        }
      });

      // Must resolve (not reject with a JSON.parse defect); the corrupt file yields no method ids.
      await Effect.runPromise(
        Effect.provide(
          treeService.restorePreviousResults(ctx) as Effect.Effect<void, never, ApexTestTreeServiceTag>,
          layerWithFs
        )
      );
      expect(applied).toEqual([u.path]);
    });

    it('disables restore via the Workspace configuration target when the user picks "Don\'t Restore Again"', async () => {
      restorePreviousResultsValue = true;
      const now = Date.now();
      const u = { path: '/r/test-result.json', toString: () => '/r/test-result.json' } as unknown as URI;
      mockGetTestResultsFolder.mockReturnValue(Effect.succeed({ toString: () => 'dir' } as unknown as URI));
      const fsService = {
        readDirectory: () => Effect.succeed([u]),
        stat: () => Effect.succeed({ mtime: now - 1000 }),
        readFile: () => Effect.succeed('{"tests":[]}')
      };
      const layerWithFs = layerWithFsService(fsService);

      // User clicks the "disable" action on the restored-results notification.
      (vscode.window.showInformationMessage as VitestMock) = vi
        .fn()
        .mockResolvedValue(nls.localize('apex_test_results_restored_disable_action'));

      const ctx = makeContext({ sessionStartTime: now, updateTestResults: () => Promise.resolve() });

      await Effect.runPromise(
        Effect.provide(
          treeService.restorePreviousResults(ctx) as Effect.Effect<void, never, ApexTestTreeServiceTag>,
          layerWithFs
        )
      );

      // Legacy behavior: the disable write targets Workspace (not Global) config.
      expect(mockSettingsService.setValue).toHaveBeenCalledWith(
        expect.any(String),
        'restore-previous-results',
        false,
        vscode.ConfigurationTarget.Workspace
      );
    });
  });
});
