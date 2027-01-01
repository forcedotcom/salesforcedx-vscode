/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ToolingTestClass } from '../testDiscovery/schemas';
import { ExtensionProviderService, getMessageFromError } from '@salesforce/effect-ext-utils';
import type { TestSuite } from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as vscode from 'vscode';
import { type URI } from 'vscode-uri';
import { APEX_TESTING_SECTION, RESULT_MAX_AGE_MS } from '../constants';
import { nls } from '../messages';
import { PackageResolutionService } from '../testDiscovery/packageResolution';
import { discoverTests } from '../testDiscovery/testDiscovery';
import { toUserFriendlyApexTestError } from '../utils/apexTestErrorMapper';
import { getTestResultsFolder } from '../utils/pathHelpers';
import { sortByMtimeAscending } from '../utils/sortHelpers';
import {
  createSuiteClassId,
  createSuiteId,
  extractClassName,
  extractSuiteName,
  isClass,
  isMethod,
  isSuite
} from '../utils/testItemUtils';
import { getCatalogFullClassName, getFullClassName, isFlowTest } from '../utils/toolingTestClassHelpers';
import {
  buildClassIdToNamespace,
  type ApexClassResolution,
  getClassPlacements,
  getResultItemId,
  makeTestExplorerProjection,
  type TestExplorerItems
} from './orgTestItems';

/** Top-level discovery failure surfaced to the user. */
class DiscoveryError extends Schema.TaggedError<DiscoveryError>()('DiscoveryError', {
  message: Schema.String
}) {}

/**
 * Maps a tooling-query rejection surfaced from resolvePackage2Members (the call boundary inside
 * populateTestItemsFromOrg). resolvePackage2Members queries Package2Member by documented columns
 * (SubjectId, SubjectKeyPrefix, SubscriberPackageId) and doesn't expose internal fallback logic.
 */
class PackageResolutionError extends Schema.TaggedError<PackageResolutionError>()('PackageResolutionError', {
  message: Schema.String
}) {}

/**
 * Restore-previous-results path failure (non-fatal: the tree is valid without restored results).
 * `uri` carries the offending result file so a per-item apply/scan failure identifies which URI failed;
 * it is optional because pre-scan failures (e.g. no default org) have no file URI to attribute.
 */
class RestoreResultsError extends Schema.TaggedError<RestoreResultsError>()('RestoreResultsError', {
  uri: Schema.optional(Schema.String),
  message: Schema.String
}) {}

/**
 * Suite-children resolution failure surfaced to the user (carries the suite name + friendly message).
 * The connection failure arrives as a ConnectionService tagged error; the suite-query wrapping maps to
 * this so the vscode boundary can notify with the legacy apex_test_resolve_suite_children_failed_message.
 */
class ResolveSuiteChildrenError extends Schema.TaggedError<ResolveSuiteChildrenError>()('ResolveSuiteChildrenError', {
  suiteName: Schema.String,
  message: Schema.String
}) {}

/**
 * Per-invocation vscode objects the tree-mutation methods (incrementalUpdate / resolveSuiteChildren) need:
 * the controller and the four tags. Params (runtime data), not service dependencies.
 */
export type TreeMutationContext = {
  controller: vscode.TestController;
  suiteTag: vscode.TestTag | undefined;
  orgOnlyTag: vscode.TestTag | undefined;
  inWorkspaceTag: vscode.TestTag | undefined;
  staleTag: vscode.TestTag | undefined;
};

/**
 * Runtime data the shell passes into discovery methods: vscode lifecycle objects (controller, tags) plus
 * two callbacks to shell-resident helpers (full tree clear + on-disk result application). These are params
 * (per-invocation runtime data), not service dependencies.
 */
export type DiscoveryContext = {
  controller: vscode.TestController;
  suiteTag: vscode.TestTag | undefined;
  orgOnlyTag: vscode.TestTag | undefined;
  inWorkspaceTag: vscode.TestTag | undefined;
  sessionStartTime: number;
  /** Full tree clear (controller.items + tree maps). */
  clearTree: () => void;
  /** Apply an on-disk result file to the live tree. Stays a callback (not a direct ApexTestExecutionService
   * call) because the execution service imports this tree service — a direct call would be a cycle. */
  updateTestResults: (uri: URI) => Promise<void>;
  staleTag: vscode.TestTag | undefined;
};

const BATCH_SIZE = 50;

type RetrievedSuites = readonly TestSuite[];

const STALE = 'stale';
const isStale = (item: vscode.TestItem): boolean => !!item.tags?.some(t => t.id === STALE);

/** Add the stale tag to an item if absent (idempotent). */
const addStaleTag = (item: vscode.TestItem, staleTag: vscode.TestTag): void => {
  const existingTags = item.tags ?? [];
  if (!existingTags.some(t => t.id === STALE)) {
    item.tags = [...existingTags, staleTag];
  }
};
const removeStaleTag = (item: vscode.TestItem): void => {
  item.tags = (item.tags ?? []).filter(t => t.id !== STALE);
};
const classHasStaleMethod = (item: vscode.TestItem): boolean =>
  [...item.children].some(([, method]) => isStale(method));

const suiteHasStaleClass = (
  classNames: ReadonlySet<string> | undefined,
  findClass: TestExplorerItems['findClass']
): boolean =>
  !!classNames &&
  [...classNames].some(className => {
    const item = findClass(className);
    return isNotUndefined(item) && isStale(item);
  });

/**
 * Surface a discovery-path failure to the user: warning when the friendly message is the
 * partial-discovery warning, error otherwise. Mirrors the legacy doDiscoverTests catch.
 */
const notifyDiscoveryFailure = Effect.fn('ApexTestTreeService.notifyDiscoveryFailure')(function* (
  e: DiscoveryError | PackageResolutionError
) {
  const friendlyMessage = toUserFriendlyApexTestError(e);
  yield* Effect.sync(
    () =>
      void (friendlyMessage === nls.localize('apex_test_discovery_partial_warning')
        ? vscode.window.showWarningMessage(friendlyMessage)
        : vscode.window.showErrorMessage(friendlyMessage))
  );
});

/**
 * Coordinates discovery, result restoration, and suite membership. The Test Explorer projection owns class and method items.
 *
 * SettingsService / FsService / ConnectionService etc. are reached ambiently via api.v2.services; they are
 * NOT declared as hard Default dependencies (that would double-provision at runtime).
 */
const makeApexTestTreeService = Effect.gen(function* () {
  const suiteItems = yield* Ref.make<Map<string, vscode.TestItem>>(new Map());
  const projection = yield* makeTestExplorerProjection;
  // 9th shared-state Ref: suite name → member class full names. Written by resolveSuiteChildren, read by
  // stale-tag propagation + the execution service's suite expansion. Was a shell Map field pre-WI-5.
  const suiteToClasses = yield* Ref.make<Map<string, Set<string>>>(new Map());
  const hasRestoredResults = yield* Ref.make(false);
  const isRestoringResults = yield* Ref.make(false);
  // Zero-arg single-shot dedup: first discover() creates+stores the Deferred, late callers await it.
  // Reset to None on completion. NOT cachedFunction (arg-keyed memoization); must re-run next refresh.
  // doDiscover handles every discovery failure (notify) and cannot fail, so the Deferred carries no
  // error — late callers await completion, matching the legacy discoveryInProgress Promise (resolves
  // after the catch+notify, never rejects).
  const inFlightDiscovery = yield* Ref.make<Option.Option<Deferred.Deferred<void>>>(Option.none());

  /** Read the current suite-items map. */
  const getSuiteItems = Effect.fn('ApexTestTreeService.getSuiteItems')(function* () {
    return yield* Ref.get(suiteItems);
  });

  /** Read the current suite→classes map (member class full names per suite). */
  const getSuiteToClasses = Effect.fn('ApexTestTreeService.getSuiteToClasses')(function* () {
    return yield* Ref.get(suiteToClasses);
  });

  /** Record the member class full names for a single suite (resolveSuiteChildren writer). */
  const setSuiteClasses = Effect.fn('ApexTestTreeService.setSuiteClasses')(function* (
    suiteName: string,
    classNames: Set<string>
  ) {
    yield* Ref.update(suiteToClasses, map => map.set(suiteName, classNames));
  });

  const reset = Effect.fn('ApexTestTreeService.reset')(function* () {
    const [suites, membership] = yield* Effect.all([Ref.get(suiteItems), Ref.get(suiteToClasses)]);
    yield* projection.clear;
    yield* Effect.sync(() => {
      suites.clear();
      membership.clear();
    });
  });

  const methodsForSelection = (
    tests: readonly vscode.TestItem[],
    membership: ReadonlyMap<string, Set<string>>,
    { findClass, findMethodItem }: TestExplorerItems
  ) =>
    tests.flatMap(test => {
      if (isMethod(test.id)) {
        const method = findMethodItem(test);
        return method ? [method] : [];
      }
      const className = isClass(test.id) ? extractClassName(test.id) : undefined;
      const suiteName = isSuite(test.id) ? extractSuiteName(test.id) : undefined;
      const classNames = className ? [className] : suiteName ? [...(membership.get(suiteName) ?? [])] : [];
      return classNames.flatMap(name => {
        const item = findClass(name);
        return item ? Array.from(item.children, ([, method]) => method) : [];
      });
    });

  const selectStaleMethods = Effect.fn('ApexTestTreeService.selectStaleMethods')(function* (
    tests: readonly vscode.TestItem[],
    locationTag: 'in-workspace' | 'org-only'
  ) {
    const membership = yield* Ref.get(suiteToClasses);
    return yield* projection.withTestItems(items =>
      methodsForSelection(tests, membership, items).filter(
        item => isStale(item) && item.tags.some(t => t.id === locationTag)
      )
    );
  });

  /** Clear stale tags for the methods that ran and parents with no remaining stale descendants. */
  const clearStaleTags = Effect.fn('ApexTestTreeService.clearStaleTags')(function* (testsToRun: vscode.TestItem[]) {
    const [suites, membership] = yield* Effect.all([Ref.get(suiteItems), Ref.get(suiteToClasses)]);
    yield* projection.withTestItems(items => {
      const methods = new Set(methodsForSelection(testsToRun, membership, items));
      methods.forEach(removeStaleTag);
      const classes = new Set([...methods].flatMap(method => (method.parent ? [method.parent] : [])));
      classes.forEach(item => {
        if (!classHasStaleMethod(item)) removeStaleTag(item);
      });
      suites.forEach((item, name) => {
        const members = membership.get(name);
        if (members && !suiteHasStaleClass(members, items.findClass)) removeStaleTag(item);
      });
    });
  });

  /**
   * Read native method IDs from a stored result. Missing or invalid files contribute no IDs to restoration.
   */
  const getMethodIdsFromResultFile = Effect.fn('ApexTestTreeService.getMethodIdsFromResultFile')(function* (
    testResultUri: URI
  ) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    // Recover a corrupt/truncated file to "no ids" (matches the doc + legacy try/catch) so a bad file
    // never becomes an uncaught defect that aborts the restore path.
    const resultContent = yield* api.v2.services.ApexTestService.use(service =>
      service.readTestResult(testResultUri)
    ).pipe(Effect.catch(() => Effect.void));
    return (resultContent?.tests ?? []).filter(test => isNotUndefined(test.methodName)).map(getResultItemId);
  });

  /**
   * Fetch Apex test suites from the org. retrieveAllSuites failure is logged and recovered to no
   * suites, so a suites outage never fails the run. Connection failure stays a DiscoveryError.
   */
  const retrieveSuites = Effect.fn('ApexTestTreeService.retrieveSuites')(() =>
    ExtensionProviderService.use(provider => provider.getServicesApi).pipe(
      Effect.flatMap(api =>
        api.v2.services.ApexTestService.use(service => service.retrieveAllSuites()).pipe(
          Effect.catch(e =>
            Effect.logError('Error retrieving suites', { error: getMessageFromError(e) }).pipe(Effect.as([]))
          )
        )
      )
    )
  );

  const writeSuiteItems = Effect.fn('ApexTestTreeService.writeSuiteItems')((
    ctx: {
      controller: vscode.TestController;
      suiteTag: vscode.TestTag | undefined;
    },
    suites: RetrievedSuites
  ) => {
    if (suites.length === 0) {
      return Effect.void;
    }

    return Ref.get(suiteItems).pipe(
      Effect.flatMap(currentSuiteItems =>
        Effect.sync(() => {
          const suiteParentItem = ctx.controller.createTestItem(
            'apex-test-suites-parent',
            nls.localize('apex_test_suites_parent_text'),
            undefined
          );
          if (ctx.suiteTag) {
            suiteParentItem.tags = [ctx.suiteTag];
          }
          suites.forEach(suite => {
            const suiteId = createSuiteId(suite.TestSuiteName);
            const suiteItem = ctx.controller.createTestItem(suiteId, suite.TestSuiteName, undefined);
            suiteItem.canResolveChildren = true;
            if (ctx.suiteTag) {
              suiteItem.tags = [ctx.suiteTag];
            }
            currentSuiteItems.set(suite.TestSuiteName, suiteItem);
            suiteParentItem.children.add(suiteItem);
          });
          ctx.controller.items.add(suiteParentItem);
        })
      )
    );
  });

  const clearSuiteParent = Effect.fn('ApexTestTreeService.clearSuiteParent')(
    (ctx: { controller: vscode.TestController }) =>
      Effect.all(
        [
          Effect.sync(() => {
            ctx.controller.items.delete('apex-test-suites-parent');
          }),
          Ref.set(suiteItems, new Map()),
          Ref.set(suiteToClasses, new Map())
        ],
        { concurrency: 1, discard: true }
      )
  );

  const resolveApexClasses = Effect.fn('ApexTestTreeService.resolveApexClasses')(function* (
    classes: readonly ToolingTestClass[]
  ) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const catalog = yield* api.v2.services.OrgMetadataCatalog;
    const classNames = classes.map(getFullClassName);
    const resolutions = yield* catalog.resolveComponents(
      classes.map(cls => ({ type: 'ApexClass', fullName: getCatalogFullClassName(cls) }))
    );
    return new Map(
      resolutions.map((resolution, index) => [
        classNames[index],
        {
          uri: resolution.preferredUri,
          inWorkspace: resolution.presence === 'both'
        } satisfies ApexClassResolution
      ])
    );
  });

  /**
   * Build the org test tree (Namespace → Package → Class → Method) from Tooling API classes.
   * The resolvePackage2Members boundary maps any rejection to PackageResolutionError.
   * Yields cooperatively every BATCH_SIZE classes (Effect.yieldNow) so a large org tree doesn't block.
   */
  const populateTestItemsFromOrg = Effect.fn('ApexTestTreeService.populateTestItemsFromOrg')(function* (
    ctx: DiscoveryContext,
    classes: ToolingTestClass[]
  ) {
    const apexClasses = classes.filter(cls => cls.testMethods?.length > 0 && !isFlowTest(cls));
    if (apexClasses.length === 0) {
      return;
    }

    const classResolutions = yield* resolveApexClasses(apexClasses).pipe(
      Effect.mapError(e => new DiscoveryError({ message: toUserFriendlyApexTestError(e) }))
    );
    const classIdToPackage = yield* PackageResolutionService.use(service =>
      service.resolve(Arr.getSomes(apexClasses.map(cls => cls.id)), buildClassIdToNamespace(apexClasses))
    ).pipe(Effect.mapError(e => new PackageResolutionError({ message: getMessageFromError(e) })));

    yield* Effect.forEach(getClassPlacements(apexClasses, classIdToPackage), (placement, index) =>
      projection
        .addClass(ctx, placement, classResolutions.get(placement.fullClassName))
        .pipe(Effect.andThen((index + 1) % BATCH_SIZE === 0 ? Effect.yieldNow : Effect.void))
    );
  });

  const restoreResultsBody = Effect.fn('ApexTestTreeService.restoreResultsBody')(function* (ctx: DiscoveryContext) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const settings = yield* api.v2.services.SettingsService;
    const restorePrevious = yield* settings.getValueOrElse(APEX_TESTING_SECTION, 'restore-previous-results', true);
    if (!restorePrevious) {
      return;
    }

    const resultDir = yield* getTestResultsFolder().pipe(
      // Pre-scan org-config failure: no result file to attribute, so uri is omitted (non-fatal).
      Effect.catchTag('NoDefaultOrgError', e => new RestoreResultsError({ message: e.message }))
    );
    const entries = yield* api.v2.services.FsService.use(service => service.readDirectory(resultDir)).pipe(
      Effect.catchTag(
        'FsServiceError',
        e => new RestoreResultsError({ uri: resultDir.toString(), message: getMessageFromError(e) })
      )
    );

    // Find all test-result JSON files. Filenames embed Salesforce test-run IDs, which are NOT
    // chronologically sortable, so we order by mtime below rather than by filename.
    const resultUris = entries.filter(
      uri => uri.path.includes('test-result') && uri.path.endsWith('.json') && !uri.path.endsWith('-codecoverage.json')
    );

    // Filter to files within the age threshold and track which methods are pre-session. Per-file
    // (Effect.forEach) so a single unreadable file fails with its own RestoreResultsError context
    // rather than aborting the whole scan.
    const now = yield* Clock.currentTimeMillis;
    const staleMethodIds = new Set<string>();
    const sessionMethodIds = new Set<string>();
    const scanned = yield* Effect.forEach(resultUris, uri =>
      api.v2.services.FsService.use(service => service.stat(uri)).pipe(
        Effect.catchTag(
          'FsServiceError',
          e => new RestoreResultsError({ uri: uri.toString(), message: getMessageFromError(e) })
        ),
        Effect.flatMap(stat =>
          now - stat.mtime > RESULT_MAX_AGE_MS
            ? Effect.succeed(Option.none<{ uri: URI; mtime: number }>())
            : getMethodIdsFromResultFile(uri).pipe(
                Effect.mapError(e => new RestoreResultsError({ uri: uri.toString(), message: getMessageFromError(e) })),
                Effect.map(methodsInFile => {
                  const targetSet = stat.mtime < ctx.sessionStartTime ? staleMethodIds : sessionMethodIds;
                  methodsInFile.forEach(methodId => targetSet.add(methodId));
                  return Option.some({ uri, mtime: stat.mtime });
                })
              )
        )
      )
    );
    const recentResults = Arr.getSomes(scanned);

    if (recentResults.length === 0) {
      return;
    }

    // Apply oldest-first (by mtime) so the most recent run's result wins for each method.
    const sortedRecent = sortByMtimeAscending(recentResults);
    const recentUris = sortedRecent.map(item => item.uri);

    // Session results override stale (a method run this session is not stale)
    sessionMethodIds.forEach(methodId => staleMethodIds.delete(methodId));

    // Apply oldest-first so most recent result for each method wins. Per-item tryPromise so a failing
    // URI surfaces in its own RestoreResultsError (not bucketed); concurrency:1 preserves oldest-first.
    yield* Effect.forEach(
      recentUris,
      uri =>
        Effect.tryPromise({
          try: () => ctx.updateTestResults(uri),
          catch: e => new RestoreResultsError({ uri: uri.toString(), message: getMessageFromError(e) })
        }),
      { concurrency: 1, discard: true }
    );

    const [suites, membership] = yield* Effect.all([Ref.get(suiteItems), Ref.get(suiteToClasses)]);
    yield* projection.withTestItems(({ getClasses, findClass }) => {
      const staleTag = ctx.staleTag;
      Array.from(getClasses()).forEach(item => {
        const methods = Array.from(item.children, ([, method]) => method);
        const staleMethods = methods.filter(method => staleMethodIds.has(method.id));
        staleMethods.forEach(method => {
          if (staleTag) addStaleTag(method, staleTag);
          ctx.controller.invalidateTestResults(method);
        });
        if (staleMethods.length > 0 && staleMethods.length === methods.length) {
          ctx.controller.invalidateTestResults(item);
        }
        if (staleTag && classHasStaleMethod(item)) addStaleTag(item, staleTag);
      });
      if (staleTag) {
        suites.forEach((item, name) => {
          if (suiteHasStaleClass(membership.get(name), findClass)) addStaleTag(item, staleTag);
        });
      }
    });

    // Most recent result's mtime (notification only); reuse the scan's mtime, no extra FsService.stat.
    const runDate = DateTime.formatLocal(DateTime.makeUnsafe(sortedRecent.at(-1)!.mtime));
    const disableAction = nls.localize('apex_test_results_restored_disable_action');
    const selection = yield* Effect.promise(() =>
      vscode.window.showInformationMessage(
        nls.localize('apex_test_results_restored_message', recentUris.length, runDate),
        disableAction
      )
    );
    if (selection === disableAction) {
      // Preserve legacy behavior: write to Workspace target (not Global).
      yield* settings.setValue(
        APEX_TESTING_SECTION,
        'restore-previous-results',
        false,
        vscode.ConfigurationTarget.Workspace
      );
    }
  });

  /**
   * Restore previous test results from on-disk result files (oldest-first so the newest run wins per
   * method), tag pre-session methods stale, and notify. test-and-set on isRestoringResults guards
   * against concurrent restores; the flag is reset in ensuring. Any failure is mapped to
   * RestoreResultsError and recovered (logWarning), since a failed restore leaves a valid empty tree.
   */
  const restorePreviousResults = Effect.fn('ApexTestTreeService.restorePreviousResults')(function* (
    ctx: DiscoveryContext
  ) {
    const proceed = yield* Ref.modify(isRestoringResults, prev => (prev ? [false, prev] : [true, true]));
    if (!proceed) {
      return;
    }

    yield* restoreResultsBody(ctx).pipe(
      // Restore is non-fatal: any failure (RestoreResultsError, or a services/workspace/settings lookup
      // failure) leaves a valid empty tree, so recover each tagged error with a warning. Only
      // RestoreResultsError carries the offending result-file uri.
      Effect.catchTags({
        RestoreResultsError: e =>
          Effect.logWarning('Failed to restore previous test results', getMessageFromError(e)).pipe(
            Effect.annotateLogs({ uri: e.uri })
          ),
        NoWorkspaceOpenError: e => Effect.logWarning('Failed to restore previous test results', getMessageFromError(e)),
        ExtensionNotFoundError: e =>
          Effect.logWarning('Failed to restore previous test results', getMessageFromError(e)),
        ExtensionActivationError: e =>
          Effect.logWarning('Failed to restore previous test results', getMessageFromError(e)),
        MissingSettingsError: e => Effect.logWarning('Failed to restore previous test results', getMessageFromError(e))
      }),
      Effect.ensuring(Ref.set(isRestoringResults, false))
    );
  });

  /**
   * Fetch suites and discovery together (`mode: "either"`), then build the org tree and restore results once.
   * Suite parent is written on suite success even if discovery fails; class items follow. doDiscover notifies.
   */
  const discoverBody = Effect.fn('ApexTestTreeService.discoverBody')(function* (ctx: DiscoveryContext) {
    // Fail fast on connection before clearTree. ConnectionService caches it for the fetches below.
    yield* ExtensionProviderService.use(provider => provider.getServicesApi).pipe(
      Effect.flatMap(api =>
        api.v2.services.ConnectionService.use(service => service.getConnection()).pipe(
          Effect.mapError(e => new DiscoveryError({ message: toUserFriendlyApexTestError(e) }))
        )
      )
    );

    yield* Effect.sync(() => ctx.clearTree());

    const [suiteResult, discoveryResult] = yield* Effect.all(
      [
        retrieveSuites().pipe(Effect.tap(suites => writeSuiteItems(ctx, suites))),
        discoverTests().pipe(Effect.mapError(e => new DiscoveryError({ message: toUserFriendlyApexTestError(e) })))
      ],
      { concurrency: 'unbounded', mode: 'result' }
    );
    const discovery = Result.flatMap(suiteResult, () => discoveryResult);
    if (Result.isFailure(discovery)) return yield* discovery.failure;
    if (discovery.success.classes.length > 0) yield* populateTestItemsFromOrg(ctx, discovery.success.classes);

    const alreadyRestored = yield* Ref.getAndSet(hasRestoredResults, true);
    if (!alreadyRestored) {
      yield* restorePreviousResults(ctx);
    }
  });

  /**
   * Run the discovery body and surface any declared failure to the user (warning vs error).
   * Only DiscoveryError and PackageResolutionError reach here: retrieveAllSuites failure is recovered
   * inside retrieveSuites (log + no suites) and RestoreResultsError inside restorePreviousResults
   * (logWarning).
   */
  const doDiscover = Effect.fn('ApexTestTreeService.doDiscover')(function* (ctx: DiscoveryContext) {
    yield* discoverBody(ctx).pipe(
      Effect.catchTags({
        DiscoveryError: notifyDiscoveryFailure,
        PackageResolutionError: notifyDiscoveryFailure
      })
    );
  });

  /**
   * Single-shot dedup over doDiscover: the first caller creates+stores a Deferred and runs the body,
   * completing it and clearing the Ref in ensuring; concurrent callers await the same in-flight
   * Deferred. doDiscover handles all failures, so completion is success-only. Re-runs on the next
   * discover (not memoized).
   */
  const discover = Effect.fn('ApexTestTreeService.discover')(function* (ctx: DiscoveryContext) {
    const fresh = yield* Deferred.make<void>();
    // Atomic test-and-set: install the fresh Deferred only if none is in flight. winner === fresh
    // means this fiber leads; otherwise it observed an in-flight Deferred to await.
    const winner = yield* Ref.modify(inFlightDiscovery, prev =>
      Option.isSome(prev) ? [prev.value, prev] : [fresh, Option.some(fresh)]
    );
    if (winner !== fresh) {
      yield* Deferred.await(winner);
      return;
    }
    yield* doDiscover(ctx).pipe(
      Effect.ensuring(
        Deferred.succeed(fresh, undefined).pipe(Effect.andThen(Ref.set(inFlightDiscovery, Option.none())))
      )
    );
    yield* Deferred.await(fresh);
  });

  /** Mark restored-results state cleared (shell refresh resets it before re-discovery). */
  const clearRestoredResults = Effect.fn('ApexTestTreeService.clearRestoredResults')(function* () {
    yield* Ref.set(hasRestoredResults, false);
  });

  /** Add a newly-discovered class to the tree under its namespace/package, resolving package membership. */
  const addClassToTree = Effect.fn('ApexTestTreeService.addClassToTree')(function* (
    ctx: TreeMutationContext,
    cls: ToolingTestClass,
    classResolutions: ReadonlyMap<string, ApexClassResolution>
  ) {
    const classIds = Option.toArray(cls.id);
    const classIdToPackage = yield* PackageResolutionService.use(service =>
      service.resolve(classIds, buildClassIdToNamespace([cls]))
    ).pipe(Effect.mapError(e => new PackageResolutionError({ message: getMessageFromError(e) })));

    yield* Effect.forEach(
      getClassPlacements([cls], classIdToPackage),
      placement => projection.addClass(ctx, placement, classResolutions.get(placement.fullClassName)),
      { discard: true }
    );
  });

  /** Apply the created/changed diff from a fresh discovery to the existing tree (add/diff/remove class). */
  const applyIncrementalDiff = Effect.fn('ApexTestTreeService.applyIncrementalDiff')(function* (
    ctx: TreeMutationContext,
    discoveredClasses: ToolingTestClass[],
    changes: Map<string, string>
  ) {
    const apexClasses = discoveredClasses.filter(cls => cls.testMethods?.length > 0 && !isFlowTest(cls));
    const discoveryMap = new Map(apexClasses.map(cls => [getFullClassName(cls), cls]));

    const classResolutions = yield* resolveApexClasses(apexClasses);

    yield* Effect.forEach(
      [...changes],
      ([fullName, changeType]) =>
        Effect.gen(function* () {
          const discoveredClass = discoveryMap.get(fullName);
          const existingClassItem = yield* projection.withTestItems(({ findClass }) => findClass(fullName));

          if (
            changeType === 'created' ||
            changeType === 'workspacePresence' ||
            (!existingClassItem && discoveredClass)
          ) {
            if (discoveredClass) {
              yield* addClassToTree(ctx, discoveredClass, classResolutions);
            }
          } else if (changeType === 'changed' && existingClassItem && discoveredClass) {
            // Always apply stale tags for filtering (remove active tags)
            yield* Effect.sync(() => {
              const staleTag = ctx.staleTag;
              if (staleTag) existingClassItem.children.forEach(methodItem => addStaleTag(methodItem, staleTag));
              // Invalidate existing results before diffing (so new methods aren't marked stale)
              ctx.controller.invalidateTestResults(existingClassItem);
              projection.updateMethods(ctx, existingClassItem, discoveredClass, classResolutions.get(fullName));
            });
          } else if (existingClassItem && !discoveredClass) {
            // Class no longer in discovery (e.g. @isTest removed) — remove it
            yield* projection.removeClass(ctx.controller, fullName);
          }
        }),
      { concurrency: 1, discard: true }
    );
  });

  /**
   * Incrementally update the tree from deployed metadata changes, preserving results for unchanged classes.
   * Non-fatal: any failure is logged and swallowed (the existing tree stays valid). Deletions apply
   * immediately. Suite and class fetches join only when both apply; otherwise only that path runs.
   */
  const incrementalUpdate = Effect.fn('ApexTestTreeService.incrementalUpdate')((
    ctx: TreeMutationContext,
    changes: Map<string, string>,
    includesSuiteChange: boolean
  ) => {
    const nonDeleteChanges = new Map([...changes].filter(([, changeType]) => changeType !== 'deleted'));
    // Handle deletions immediately (no API call needed)
    return Effect.forEach(
      [...changes].filter(([, changeType]) => changeType === 'deleted'),
      ([fullName]) => projection.removeClass(ctx.controller, fullName),
      { concurrency: 1, discard: true }
    ).pipe(
      Effect.andThen(
        Match.value({
          discover: nonDeleteChanges.size > 0,
          suites: includesSuiteChange
        }).pipe(
          Match.when({ discover: true, suites: true }, () =>
            // Discovery failure fails this join before either write, so the suite parent is not deleted.
            Effect.all([retrieveSuites(), discoverTests()], { concurrency: 'unbounded' }).pipe(
              Effect.tap(([, discoveryResult]) => applyIncrementalDiff(ctx, discoveryResult.classes, nonDeleteChanges)),
              Effect.tap(() => clearSuiteParent(ctx)),
              Effect.flatMap(([suites]) => writeSuiteItems(ctx, suites))
            )
          ),
          Match.when({ discover: true, suites: false }, () =>
            discoverTests().pipe(
              Effect.flatMap(discoveryResult => applyIncrementalDiff(ctx, discoveryResult.classes, nonDeleteChanges))
            )
          ),
          Match.when({ discover: false, suites: true }, () => refreshSuiteItems(ctx)),
          Match.orElse(() => Effect.void)
        )
      ),
      // Broad by design: the inner pipeline mixes error types (discoverTests fails with a plain `Error`,
      // addClassToTree with PackageResolutionError), and incremental update is a non-fatal optimization —
      // any failure logs and leaves the existing tree valid, so there's no need to switch per tag.
      Effect.catch(error =>
        Effect.logWarning('Incremental test-tree update failed (non-fatal)', {
          message: toUserFriendlyApexTestError(error)
        })
      )
    );
  });

  /**
   * Lazily resolve a suite's member classes (Tooling API) into placeholder child items and record the
   * suite→classes mapping in the Ref. Connection/query failures map to ResolveSuiteChildrenError for the
   * vscode boundary to notify.
   */
  const resolveSuiteChildren = Effect.fn('ApexTestTreeService.resolveSuiteChildren')(function* (
    ctx: TreeMutationContext,
    suiteItem: vscode.TestItem
  ) {
    // If children are already populated, skip
    if (suiteItem.children.size > 0) {
      return;
    }
    const suiteName = extractSuiteName(suiteItem.id);
    if (!suiteName) {
      return;
    }

    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const classesInSuite = yield* api.v2.services.ApexTestService.use(service =>
      service.getTestsInSuite(suiteName)
    ).pipe(Effect.mapError(e => new ResolveSuiteChildrenError({ suiteName, message: toUserFriendlyApexTestError(e) })));
    const classNames =
      classesInSuite.length === 0
        ? []
        : yield* api.v2.services.QueryService.use(service =>
            service.query(
              {
                soql: `SELECT Id, Name, NamespacePrefix FROM ApexClass WHERE Id IN (${classesInSuite
                  .map(record => `'${record.ApexClassId.replaceAll("'", "''")}'`)
                  .join(',')})`,
                tooling: true
              },
              Schema.Struct({
                Name: Schema.String,
                NamespacePrefix: Schema.String.pipe(Schema.NullOr, Schema.optional)
              })
            )
          ).pipe(
            Effect.flatMap(queryResult => Stream.runCollect(queryResult.records)),
            Effect.map(records =>
              records.map(record =>
                record.NamespacePrefix?.trim() ? `${record.NamespacePrefix}.${record.Name}` : record.Name
              )
            ),
            Effect.mapError(e => new ResolveSuiteChildrenError({ suiteName, message: toUserFriendlyApexTestError(e) }))
          );

    if (classNames.length === 0) {
      yield* Effect.logDebug('No test classes found for suite', { suiteName });
      return;
    }

    // Store the mapping of suite to classes (full class names for lookup)
    yield* setSuiteClasses(suiteName, new Set(classNames));

    yield* projection.withTestItems(({ findClass }) => {
      // Add class items as children of the suite (placeholders; actual class items live under namespace/package)
      classNames.forEach(className => {
        const existingClassItem = findClass(className);
        const classItem = ctx.controller.createTestItem(
          createSuiteClassId(suiteName, className),
          className,
          existingClassItem?.uri
        );
        suiteItem.children.add(classItem);
      });
    });
  });

  /**
   * Suite-only refresh: clear the suite parent and Refs, then re-query the org.
   * Used when incrementalUpdate has a suite change and no non-delete class change.
   */
  const refreshSuiteItems = Effect.fn('ApexTestTreeService.refreshSuiteItems')((ctx: TreeMutationContext) =>
    clearSuiteParent(ctx).pipe(
      Effect.andThen(retrieveSuites()),
      Effect.flatMap(suites => writeSuiteItems(ctx, suites))
    )
  );

  /** Clear every suite item's children so they re-query from the org on next expand. */
  const clearAllSuiteChildren = Effect.fn('ApexTestTreeService.clearAllSuiteChildren')(function* () {
    const currentSuiteItems = yield* Ref.get(suiteItems);
    yield* Effect.sync(() => {
      currentSuiteItems.forEach(suiteItem => suiteItem.children.replace([]));
    });
  });

  return {
    // isRestoringResults is exposed only as a test seam for the test-and-set guard; the other Refs
    // and the discovery sub-steps (retrieveSuites/writeSuiteItems/populateTestItemsFromOrg) stay private so callers
    // cannot bypass discover()'s single-shot dedup or mutate tree state directly.
    isRestoringResults,
    withTestItems: projection.withTestItems,
    getSuiteItems,
    getSuiteToClasses,
    selectStaleMethods,
    clearStaleTags,
    reset,
    clearRestoredResults,
    restorePreviousResults,
    discover,
    incrementalUpdate,
    resolveSuiteChildren,
    clearAllSuiteChildren
  };
});

export class ApexTestTreeService extends Context.Service<
  ApexTestTreeService,
  Effect.Success<typeof makeApexTestTreeService>
>()('ApexTestTreeService') {
  public static readonly layer = Layer.effect(ApexTestTreeService, makeApexTestTreeService);
}
