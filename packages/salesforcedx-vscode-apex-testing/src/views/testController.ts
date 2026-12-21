/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { ProgressAndSuccessCommandKey } from '../utils/notificationMode';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { OrgMetadataComponentReference } from '@salesforce/vscode-services/v2';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { APEX_TESTING_SECTION, RETRIEVE_TEST_CODE_COVERAGE } from '../constants';
import { nls } from '../messages';
import { messages } from '../messages/i18n';
import { getApexTestingRuntime } from '../services/extensionProvider';
import { notificationService } from '../utils/notificationHelpers';
import { getTestResultsFolder } from '../utils/pathHelpers';
import { isClass, isMethod, isSuite } from '../utils/testItemUtils';
import { ApexTestExecutionService, type ApexTestRunScope, type ExecutionContext } from './apexTestExecutionService';
import { ApexTestTreeService, type DiscoveryContext, type TreeMutationContext } from './apexTestTreeService';

const TEST_CONTROLLER_ID = 'sf.apex.testController';

/** Clear all suite children so they re-query from the org (delegates to the tree service). */
export const clearAllSuiteChildren = (): void =>
  getApexTestingRuntime().runSync(ApexTestTreeService.use(service => service.clearAllSuiteChildren()));

export class ApexTestController {
  private controller: vscode.TestController;
  private inWorkspaceTag: vscode.TestTag | undefined;
  private orgOnlyTag: vscode.TestTag | undefined;
  private suiteTag: vscode.TestTag | undefined;
  private staleTag: vscode.TestTag | undefined;
  private readonly sessionStartTime = DateTime.nowUnsafe().pipe(DateTime.toEpochMillis);
  private discoveryRequested = false;
  private initialResolutionPromise: Promise<void> | undefined;
  private readonly runProfiles: readonly {
    profile: vscode.TestRunProfile;
    label: string;
    coverageLabel: string;
  }[];

  constructor() {
    this.controller = vscode.tests.createTestController(TEST_CONTROLLER_ID, nls.localize('test_view_name'));
    // Create a tag for tests that exist in both workspace and org (enables filtering in Test Explorer)
    this.inWorkspaceTag = new vscode.TestTag('in-workspace');
    // Create a tag for org-only tests (tests that exist in org but not in local workspace)
    this.orgOnlyTag = new vscode.TestTag('org-only');
    // Create a tag for test suites
    this.suiteTag = new vscode.TestTag('test-suite');
    // Create tag for result freshness (accessibility/filtering)
    this.staleTag = new vscode.TestTag('stale');
    this.runProfiles = this.setupRunProfiles();
    this.setupRefreshHandler();
    this.setupResolveHandler();
  }

  public getController(): vscode.TestController {
    return this.controller;
  }

  public watchRunProfileCoverage() {
    const profiles = this.runProfiles;
    return Effect.gen(function* () {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      const settings = yield* api.v2.services.SettingsService;
      const settingsChanges = yield* api.v2.services.SettingsChangePubSub;
      yield* Stream.fromPubSub(settingsChanges).pipe(
        Stream.filter(event => event.affectsConfiguration(`${APEX_TESTING_SECTION}.${RETRIEVE_TEST_CODE_COVERAGE}`)),
        Stream.merge(Stream.succeed(undefined)),
        Stream.runForEach(() =>
          settings.getValueOrElse(APEX_TESTING_SECTION, RETRIEVE_TEST_CODE_COVERAGE, false).pipe(
            Effect.map(enabled => {
              profiles.forEach(({ profile, label, coverageLabel }) => {
                profile.label = enabled ? coverageLabel : label;
              });
            })
          )
        )
      );
    });
  }

  private refreshPromise: Promise<void> | undefined;
  private restorationPromise: Promise<void> | undefined;

  public isDiscoveryRequested(): boolean {
    return this.discoveryRequested;
  }

  private async resolveInitialTests(): Promise<void> {
    if (this.initialResolutionPromise) {
      await this.initialResolutionPromise;
      return;
    }
    if (this.discoveryRequested) {
      await this.refreshPromise;
      return;
    }
    this.initialResolutionPromise = getApexTestingRuntime()
      .runPromise(
        Effect.gen(function* () {
          const api = yield* (yield* ExtensionProviderService).getServicesApi;
          return (yield* SubscriptionRef.get(yield* api.v2.services.TargetOrgRef)).orgId;
        })
      )
      .then(orgId => {
        if (this.discoveryRequested) return this.refreshPromise;
        this.discoveryRequested = true;
        return orgId ? this.refresh() : undefined;
      })
      .finally(() => {
        this.initialResolutionPromise = undefined;
      });
    await this.initialResolutionPromise;
  }

  /**
   * Refresh the test tree. Concurrent calls join the in-flight refresh rather than
   * starting a second one — a concurrent resetState() mid-discovery would invalidate
   * the connection and leave the tree permanently empty.
   */
  public refresh(): Promise<void> {
    this.discoveryRequested = true;
    this.refreshPromise ??= this.doRefresh().finally(() => {
      this.refreshPromise = undefined;
    });
    return this.refreshPromise;
  }

  private async doRefresh(): Promise<void> {
    await this.restorationPromise;
    await this.resetState();
    await this.discoverTests();
    this.restorePreviousResults();
  }

  /** Restore persisted results after VS Code has finished resolving the test tree. */
  private restorePreviousResults(): void {
    this.restorationPromise ??= getApexTestingRuntime()
      .runPromise(ApexTestTreeService.use(service => service.restorePreviousResults(this.buildDiscoveryContext())))
      .finally(() => {
        this.restorationPromise = undefined;
      });
  }

  /**
   * Clears all test items without re-discovering. Used to reach the no-org state
   * (e.g. logout / delete default org) without requiring a window reload.
   */
  public async clearAllTestItems(): Promise<void> {
    await this.restorationPromise;
    await this.resetState();
  }

  /** Drop the connection/caches, empty the tree, and re-arm result restoration for the next discovery. */
  private async resetState(): Promise<void> {
    this.clearTestItems();
    await getApexTestingRuntime().runPromise(
      Effect.gen(function* () {
        const api = yield* (yield* ExtensionProviderService).getServicesApi;
        // Drop the shared cached connection so the next getConnection() reloads AuthInfo from disk.
        yield* api.v2.services.ConnectionService.use(service => service.invalidateCachedConnections());
        yield* ApexTestTreeService.use(service => service.clearRestoredResults());
      })
    );
  }

  /** Build the per-invocation runtime data the tree service needs (vscode objects + shell callbacks). */
  private buildDiscoveryContext(): DiscoveryContext {
    return {
      controller: this.controller,
      suiteTag: this.suiteTag,
      orgOnlyTag: this.orgOnlyTag,
      inWorkspaceTag: this.inWorkspaceTag,
      sessionStartTime: this.sessionStartTime,
      clearTree: () => this.clearTestItems(),
      updateTestResults: (uri: URI) =>
        getApexTestingRuntime().runPromise(
          ApexTestExecutionService.use(service => service.updateTestResults(this.buildExecutionContext(), uri))
        ),
      staleTag: this.staleTag
    };
  }

  /** Build the per-invocation vscode objects the tree-mutation methods need (controller + tags). */
  private buildTreeMutationContext(): TreeMutationContext {
    return {
      controller: this.controller,
      suiteTag: this.suiteTag,
      orgOnlyTag: this.orgOnlyTag,
      inWorkspaceTag: this.inWorkspaceTag,
      staleTag: this.staleTag
    };
  }

  // eslint-disable-next-line class-methods-use-this
  public async clearResults(): Promise<void> {
    void vscode.commands.executeCommand('testing.clearTestResults');

    // Non-fatal: result folder may not exist yet, or deletion may fail. Log + continue.
    await getApexTestingRuntime().runPromise(
      Effect.gen(function* () {
        const api = yield* (yield* ExtensionProviderService).getServicesApi;
        const { orgId } = yield* api.v2.services.TargetOrgRef.use(SubscriptionRef.get);
        const resultDir = yield* getTestResultsFolder();
        yield* api.v2.services.FsService.use(service => service.safeDelete(resultDir, { recursive: true }));
        if (orgId) yield* ApexTestExecutionService.use(service => service.clearLatestResult(orgId));
      }).pipe(
        Effect.catchTags({
          NoDefaultOrgError: error => Effect.logWarning('Failed to delete test results folder', { error }),
          NoWorkspaceOpenError: error => Effect.logWarning('Failed to delete test results folder', { error }),
          ExtensionNotFoundError: error => Effect.logWarning('Failed to delete test results folder', { error }),
          ExtensionActivationError: error => Effect.logWarning('Failed to delete test results folder', { error })
        }),
        Effect.withSpan('ApexTestController.clearResults')
      )
    );
  }

  public async discoverTests(): Promise<void> {
    // Single-shot dedup + catchTags-based failure notification live in the tree service (discover).
    await getApexTestingRuntime().runPromise(
      ApexTestTreeService.use(service => service.discover(this.buildDiscoveryContext()))
    );
  }

  /**
   * Incrementally updates the test tree based on deployed metadata changes (delegated to the tree service).
   * Unlike discoverTests/refresh, this preserves existing test results for unchanged classes.
   */
  public async incrementalUpdate(changes: Map<string, string>, includesSuiteChange: boolean): Promise<void> {
    await getApexTestingRuntime().runPromise(
      ApexTestTreeService.use(service =>
        service.incrementalUpdate(this.buildTreeMutationContext(), changes, includesSuiteChange)
      )
    );
  }

  // Watcher boundary: the execution service owns the dedup (lastProcessedResultFile Ref) + result apply.
  public async onResultFileCreate(apexTestDir: URI, testResultUri: URI): Promise<void> {
    await getApexTestingRuntime().runPromise(
      ApexTestExecutionService.use(service =>
        service.onResultFileCreate(this.buildExecutionContext(), apexTestDir, testResultUri)
      )
    );
  }

  private clearTestItems(): void {
    void vscode.commands.executeCommand('testing.clearTestResults');
    this.controller.items.replace([]);
    // The suite/class/method/classToParent/suiteToClasses maps live in the tree service; reset clears them in place.
    getApexTestingRuntime().runSync(ApexTestTreeService.use(service => service.reset()));
  }

  private setupRunProfiles() {
    // Default Run uses no profile tag so VS Code applies it to every test in the tree. Tagged profiles are skipped
    // for org-only tests, which incorrectly forced the org-wide profile for "Run all". Workspace-only filtering is
    // applied in runTests for implicit full runs (empty/undefined include), including when the explorer passes the
    // visible/filtered set as include.
    const runProfiles = [
      {
        label: nls.localize('run_tests_workspace_default_title'),
        coverageLabel: nls.localize('run_workspace_tests_with_coverage_title'),
        scope: 'workspace-first',
        isDefault: true,
        tag: undefined
      },
      {
        label: nls.localize('run_tests_title'),
        coverageLabel: nls.localize('run_org_tests_with_coverage_title'),
        scope: 'all-org',
        isDefault: false,
        tag: undefined
      },
      {
        label: nls.localize('run_stale_workspace_tests_title'),
        coverageLabel: nls.localize('run_stale_workspace_tests_with_coverage_title'),
        scope: 'stale-workspace',
        isDefault: false,
        tag: this.staleTag
      },
      {
        label: nls.localize('run_stale_org_tests_title'),
        coverageLabel: nls.localize('run_stale_org_tests_with_coverage_title'),
        scope: 'stale-org',
        isDefault: false,
        tag: this.staleTag
      }
    ] as const;

    // VS Code derives the profile ID from its registration label.
    const profiles = runProfiles.map(({ label, coverageLabel, scope, isDefault, tag }) => ({
      label,
      coverageLabel,
      profile: this.controller.createRunProfile(
        label,
        vscode.TestRunProfileKind.Run,
        (request, token) => this.runTests(request, token, false, scope),
        isDefault,
        tag
      )
    }));

    // Esbuild removes desktop-only test commands from the web bundle.
    // @effect-diagnostics-next-line processEnv:off
    if (process.env.ESBUILD_PLATFORM !== 'web') {
      this.controller.createRunProfile(
        nls.localize('debug_tests_title'),
        vscode.TestRunProfileKind.Debug,
        (request, token) => this.runTests(request, token, true, 'workspace-first')
      );
    }

    return profiles;
  }

  private setupRefreshHandler(): void {
    this.controller.refreshHandler = async () => {
      await this.refresh();
    };
  }

  /** Loads the initial tree on demand, then resolves suite children when expanded. */
  private setupResolveHandler(): void {
    this.controller.resolveHandler = async (test: vscode.TestItem | undefined) => {
      if (!test) {
        await this.resolveInitialTests();
        return;
      }

      // If it's a suite, resolve its children (test classes)
      if (isSuite(test.id)) {
        await this.resolveSuiteChildren(test);
      }
    };
  }

  /**
   * Opens an org-only test class in a virtual editor
   */
  // eslint-disable-next-line class-methods-use-this
  public async openOrgOnlyTest(test: vscode.TestItem): Promise<void> {
    return openOrgOnlyTest(test);
  }

  public async retrieveOrgOnlyClass(test: vscode.TestItem): Promise<void> {
    if (!isClass(test.id) || !test.uri) {
      return;
    }
    await this.retrieveOrgOnlyClassFromUri(URI.revive(test.uri));
  }

  // Public command boundary retained for callers that retrieve directly from a virtual document URI.
  // eslint-disable-next-line class-methods-use-this
  public async retrieveOrgOnlyClassFromUri(uri: URI): Promise<void> {
    const reference = await getApexTestingRuntime().runPromise(getApexClassReference(uri));
    if (!reference) {
      return;
    }
    const executionName = nls.localize('apex_test_retrieve_org_only_class_text');
    await getApexTestingRuntime().runPromise(
      retrieveOrgOnlyClass(uri, reference, executionName).pipe(
        // Cancellation gets its own informational notification (fire-and-forget → Effect.sync, no response awaited).
        Effect.catchTag('UserCancellationError', () =>
          Effect.sync(
            () => void notificationService.showInformationMessage(nls.localize('apex_test_retrieve_canceled'))
          )
        ),
        // Every other retrieve/open failure: log the specific error (preserve diagnostics), then the
        // failed-execution notice. catchTags keyed to the inferred failure tags — never a blanket swallow.
        Effect.catchTags({
          MetadataRetrieveError: error => notifyRetrieveFailure(error, executionName),
          ExtensionNotFoundError: error => notifyRetrieveFailure(error, executionName),
          ExtensionActivationError: error => notifyRetrieveFailure(error, executionName),
          FsServiceError: error => notifyRetrieveFailure(error, executionName)
        })
      )
    );
  }

  /** Resolve-handler boundary for suite expansion: delegates to the tree service, mapping the tagged
   * ResolveSuiteChildrenError to the legacy user-facing notification message. */
  private async resolveSuiteChildren(suiteItem: vscode.TestItem): Promise<void> {
    const ctx = this.buildTreeMutationContext();
    await getApexTestingRuntime().runPromise(
      ApexTestTreeService.use(service => service.resolveSuiteChildren(ctx, suiteItem)).pipe(
        Effect.catchTag('ResolveSuiteChildrenError', error =>
          Effect.sync(
            () =>
              void vscode.window.showErrorMessage(
                nls.localize('apex_test_resolve_suite_children_failed_message', error.suiteName, error.message)
              )
          )
        )
      )
    );
  }

  /** Build the per-invocation runtime data the execution service needs (sibling to buildDiscoveryContext). */
  private buildExecutionContext(): ExecutionContext {
    return {
      controller: this.controller,
      orgOnlyTag: this.orgOnlyTag,
      inWorkspaceTag: this.inWorkspaceTag
    };
  }

  // Single VS Code boundary for the run-profile callback: the execution pipeline stays an Effect until the
  // runPromise here. The service owns gather/scope/expand/execute/debug + result processing.
  private async runTests(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    isDebug: boolean,
    runScope: ApexTestRunScope
  ): Promise<void> {
    if (!this.discoveryRequested && !request.include?.length) await this.refresh();
    await getApexTestingRuntime().runPromise(
      ApexTestExecutionService.use(service =>
        service.runTests(this.buildExecutionContext(), request, token, isDebug, runScope)
      )
    );
  }

  public dispose(): void {
    this.controller.dispose();
  }
}

// Module-level utility functions extracted from ApexTestController

// Log the specific retrieve/open failure (preserve diagnostics) then show the generic failed-execution notice.
const notifyRetrieveFailure = (error: unknown, executionName: string) =>
  Effect.logWarning('Failed to retrieve org-only Apex class', { error }).pipe(
    Effect.andThen(Effect.sync(() => notificationService.showFailedExecution(executionName)))
  );

// Retrieve an org-only Apex class into the workspace and open it. MetadataRetrieveService publishes the
// successful operation; apexMetadataChangeWatcher applies the targeted tree update without collapsing
// unrelated Test Explorer nodes. Retrieve/open failures propagate on the error channel for the boundary
// to map (cancellation → canceled notification, everything else → showFailedExecution).
const retrieveOrgOnlyClass = Effect.fn('ApexTestController.retrieveOrgOnlyClassFromUri')(function* (
  uri: URI,
  reference: OrgMetadataComponentReference,
  executionName: string
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const catalog = yield* api.v2.services.OrgMetadataCatalog;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const command: ProgressAndSuccessCommandKey = messages.apex_test_retrieve_org_only_class_text;
  const progressLocation = yield* notificationMode.getProgressLocation(command);
  yield* api.v2.services.MetadataRetrieveService.use(service =>
    service.retrieve([{ type: reference.xmlName, fullName: reference.fullName }], {
      ignoreConflicts: true,
      progressLocation
    })
  ).pipe(
    Effect.andThen(catalog.resolveComponents([{ type: reference.xmlName, fullName: reference.fullName }])),
    Effect.flatMap(([resolution]) =>
      resolution
        ? api.v2.services.FsService.use(service =>
            service.showTextDocument(resolution.preferredUri, {
              preview: false,
              viewColumn: vscode.ViewColumn.Active,
              preserveFocus: false
            })
          ).pipe(Effect.andThen(closeEditorTabByUri(uri)))
        : Effect.void
    ),
    Effect.tap(() =>
      notificationMode.showSuccessNotification(
        command,
        nls.localize('apex_test_successful_execution_message', executionName)
      )
    )
  );
});

const openOrgOnlyTest = async (test: vscode.TestItem): Promise<void> => {
  if (!test.uri) {
    return;
  }
  const testUri = test.uri;
  const editor = await getApexTestingRuntime().runPromise(
    Effect.gen(function* () {
      const api = yield* (yield* ExtensionProviderService).getServicesApi;
      return yield* api.v2.services.FsService.use(service =>
        service.showTextDocument(testUri, {
          preview: false,
          viewColumn: vscode.ViewColumn.Active
        })
      );
    }).pipe(Effect.withSpan('ApexTesting.openOrgOnlyTest'))
  );
  if (isMethod(test.id) && test.range) {
    editor.selection = new vscode.Selection(test.range.start, test.range.start);
    editor.revealRange(test.range, vscode.TextEditorRevealType.InCenter);
  }
};

const apexClassReferenceFromUri = (
  uri: URI,
  orgMetadataScheme: string
): { readonly orgId: string; readonly reference: OrgMetadataComponentReference } | undefined => {
  if (uri.scheme !== orgMetadataScheme) return undefined;
  const [, root, orgId, xmlName, ...fullNameSegments] = uri.path.split('/');
  const finalSegment = fullNameSegments.at(-1);
  if (root !== 'orgs' || !orgId || xmlName !== 'ApexClass' || !finalSegment?.endsWith('.cls')) return undefined;
  const fullName = [...fullNameSegments.slice(0, -1), finalSegment.slice(0, -'.cls'.length)].join('/');
  return fullName ? { orgId, reference: { xmlName, fullName } } : undefined;
};

const getApexClassReference = Effect.fn('ApexTesting.getApexClassReference')(function* (uri: URI) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const location = apexClassReferenceFromUri(uri, api.v2.services.ORG_METADATA_SCHEME);
  if (!location) return undefined;
  const activeOrgId = (yield* SubscriptionRef.get(yield* api.v2.services.TargetOrgRef)).orgId;
  return location.orgId === activeOrgId ? location.reference : undefined;
});

// Batch-close text-input tabs matching predicate. No-op on web (tabGroups absent).
const closeMatchingTabs = Effect.fn('ApexTesting.closeMatchingTabs')(function* (predicate: (uri: URI) => boolean) {
  const tabGroupsApi = vscode.window.tabGroups;
  if (!tabGroupsApi) {
    return;
  }
  const tabsToClose = tabGroupsApi.all.flatMap(group =>
    group.tabs.filter(tab => tab.input instanceof vscode.TabInputText && predicate(tab.input.uri))
  );
  if (tabsToClose.length > 0) {
    yield* Effect.promise(() => tabGroupsApi.close(tabsToClose, true));
  }
});

const closeEditorTabByUri = Effect.fn('ApexTesting.closeEditorTabByUri')(function* (uri: URI) {
  // Compare via FsService.HashableUri (structural Equal) rather than hand-rolled toString().
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const HashableUri = (yield* api.v2.services.FsService).HashableUri;
  const target = HashableUri.fromUri(uri);
  yield* closeMatchingTabs(tabUri => Equal.equals(HashableUri.fromUri(tabUri), target));
});

// eslint-disable-next-line functional/no-let -- module-level lazy singleton, assigned once via ??= in getTestController
let testControllerInst: ApexTestController | undefined;

export const getTestController = (): ApexTestController => {
  testControllerInst ??= new ApexTestController();
  return testControllerInst;
};

/**
 * Disposes the test controller instance (used when switching UI modes)
 */
export const disposeTestController = (): void => {
  if (testControllerInst) {
    testControllerInst.dispose();
    testControllerInst = undefined;
  }
};
