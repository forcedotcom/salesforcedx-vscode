/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as DeclarationapexTestRunUtils from './apexTestRunUtils';
import type { ToolingTestClass } from '../testDiscovery/schemas';
import type { ProgressAndSuccessCommandKey } from '../utils/notificationMode';
import type * as DeclarationutilspathHelpers from '../utils/pathHelpers';
import type * as DeclarationviewsapexTestExecutionService from '../views/apexTestExecutionService';
import type * as DeclarationviewsapexTestTreeService from '../views/apexTestTreeService';
import type * as Declarationsalesforceapexnodeeffect from '@salesforce/apex-node/effect';
import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import type { BuildAsyncPayloadOptions } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import { and, not } from 'effect/Predicate';
import type * as DeclarationeffectSchema from 'effect/Schema';
import { window } from 'vscode';
import { nls } from '../messages';
import { messages } from '../messages/i18n';
import { discoverTests } from '../testDiscovery/testDiscovery';
import { ApexTestRunCacheService } from '../testRunCache/apexTestRunCacheService';
import { type ApexTestQuickPickItem } from '../utils/fileHelpers';
import { showRunOutcomeNotification } from '../utils/notificationHelpers';
import { getTestResultsFolder } from '../utils/pathHelpers';
import { getFullClassName, isFlowTest } from '../utils/toolingTestClassHelpers';
import { getRunCommandContext, resolveRunInputs, runApexTests } from './apexTestRunUtils';

// Suite runs delegate to runSelectedTests too, but getRunCommandContext always resolves the "SFDX: Run
// Apex Tests" executionName (pre-existing behavior), so a single command key covers both callers.
const COMMAND: ProgressAndSuccessCommandKey = messages.apex_test_run_text;

/** Apex classes worth offering in the quick pick: not a Flow test, and has at least one test method */
const isRunnableTestClass = and(not(isFlowTest), (cls: ToolingTestClass) => (cls.testMethods?.length ?? 0) > 0);

/** Prompt the user to pick a test target (suite, class, or all). Fails with UserCancellationError on dismiss. */
const selectTests = Effect.fn('apexTestRun.selectTests')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const progressLocation = yield* notificationMode.getProgressLocation(COMMAND);

  const buildItems = Effect.fn('apexTestRun.selectTests.buildItems')(function* () {
    const suiteAndClassItems = yield* Effect.all(
      {
        suiteItems: api.v2.services.ApexTestService.use(service => service.retrieveAllSuites()).pipe(
          Effect.map(suites =>
            suites.map(
              (suite): ApexTestQuickPickItem => ({
                label: suite.TestSuiteName,
                description: suite.id,
                type: 'Suite' as const
              })
            )
          )
        ),
        classItems: discoverTests().pipe(
          Effect.map(discoveryResult =>
            discoveryResult.classes.filter(isRunnableTestClass).map(
              (cls): ApexTestQuickPickItem => ({
                label: cls.name,
                description: Option.getOrUndefined(cls.namespacePrefix),
                type: 'Class' as const,
                fullClassName: getFullClassName(cls)
              })
            )
          )
        )
      },
      { concurrency: 'unbounded' }
    ).pipe(
      // No org or discovery failed; quick pick will only show All/AllLocal
      Effect.catch(() => Effect.succeed({ suiteItems: [], classItems: [] }))
    );

    return [
      ...suiteAndClassItems.suiteItems,
      {
        label: nls.localize('apex_test_run_all_local_test_label'),
        description: nls.localize('apex_test_run_all_local_tests_description_text'),
        type: 'AllLocal' as const
      },
      {
        label: nls.localize('apex_test_run_all_test_label'),
        description: nls.localize('apex_test_run_all_tests_description_text'),
        type: 'All' as const
      },
      ...suiteAndClassItems.classItems
    ];
  });

  return yield* buildItems().pipe(
    promptService.withCancellableProgress(nls.localize('retrieving_tests_message'), progressLocation),
    Effect.flatMap(items => Effect.promise(() => window.showQuickPick<ApexTestQuickPickItem>(items))),
    Effect.flatMap(selection => promptService.considerUndefinedAsCancellation(selection))
  );
});

/** Command entrypoint: pick a test target and run it. */
export const apexTestRun: () => Effect.Effect<
  void,
  | DeclarationutilspathHelpers.NoDefaultOrgError
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError
  | Declarationsalesforcevscodeservicesv2.NoWorkspaceOpenError
  | Declarationsalesforcevscodeservicesv2.SettingsError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateConfigAggregatorError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateAuthInfoError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateConnectionError
  | Declarationsalesforcevscodeservicesv2.NoTargetOrgConfiguredError
  | Declarationsalesforcevscodeservicesv2.AccessTokenExpiredError
  | Declarationsalesforceapexnodeeffect.ApexReportError
  | Declarationsalesforceapexnodeeffect.ApexOperationError
  | Declarationsalesforceapexnodeeffect.ApexResponseDecodeError
  | Declarationsalesforcevscodeservicesv2.FailedToResolveSfProjectError
  | Declarationsalesforcevscodeservicesv2.UserCancellationError
  | DeclarationapexTestRunUtils.ApexTestRunError,
  | ExtensionProviderService
  | Declarationsalesforcevscodeservicesv2.TargetOrgRef
  | Declarationsalesforcevscodeservicesv2.WorkspaceService
  | Declarationsalesforcevscodeservicesv2.FsService
  | Declarationsalesforcevscodeservicesv2.SettingsService
  | Declarationsalesforcevscodeservicesv2.ChannelService
  | ApexTestRunCacheService
  | Declarationsalesforcevscodeservicesv2.ApexTestService
  | Declarationsalesforcevscodeservicesv2.NotificationModeService
  | Declarationsalesforcevscodeservicesv2.ConnectionService
  | DeclarationviewsapexTestTreeService.ApexTestTreeService
  | DeclarationviewsapexTestExecutionService.ApexTestExecutionService
  | Declarationsalesforcevscodeservicesv2.ProjectService
  | Declarationsalesforcevscodeservicesv2.PromptService
> = Effect.fn('apexTestRun')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* api.v2.services.ProjectService.use(service => service.getSfProject());
  yield* runSelectedTests(yield* selectTests());
});

/** Shared helper: build the payload for a selected quick-pick item, run it with cancellable progress +
 * completion sentinel, and notify success/failure with a single combined toast (success message + an
 * "Open Report" action when report generation succeeded). Returns the TestResult, or undefined when the
 * stream produced no terminal result. User cancellation fails the fiber with
 * UserCancellationError rather than resolving to undefined.
 * Used by the run-tests command palette and the suite-run command. */
export const runSelectedTests: (selection: ApexTestQuickPickItem) => Effect.Effect<
  | {
      readonly summary: {
        readonly failRate: string;
        readonly testsRan: number;
        readonly orgId: string;
        readonly outcome: 'Aborted' | 'Completed' | 'Failed' | 'Passed' | 'Processing' | 'Queued' | 'Skipped';
        readonly passing: number;
        readonly failing: number;
        readonly skipped: number;
        readonly passRate: string;
        readonly skipRate: string;
        readonly testStartTime: string;
        readonly testExecutionTimeInMs: number;
        readonly testTotalTimeInMs: number;
        readonly testSetupTimeInMs?: number | undefined;
        readonly commandTimeInMs: number;
        readonly hostname: string;
        readonly username?: string | undefined;
        readonly testRunId?: string | undefined;
        readonly userId?: string | undefined;
        readonly testRunCoverage?: string | undefined;
        readonly orgWideCoverage?: string | undefined;
        readonly totalLines?: number | undefined;
        readonly coveredLines?: number | undefined;
      };
      readonly tests: {
        readonly id?: /** Apex classes worth offering in the quick pick: not a Flow test, and has at least one test method */
          string | undefined;
        readonly queueItemId?: string | undefined;
        readonly stackTrace?: string | null | undefined;
        readonly message?: string | null | undefined;
        readonly asyncApexJobId?: string | undefined;
        readonly methodName?: string | undefined;
        readonly outcome: 'CompileFail' | 'Fail' | 'Pass' | 'Skip';
        readonly apexLogId?: string | null | undefined;
        readonly apexClass: {
          readonly id?: string | undefined;
          readonly name: string;
          readonly namespacePrefix?: string | null | undefined;
          readonly fullName: string;
        };
        readonly runTime: number;
        readonly testTimestamp?: string | undefined;
        readonly fullName: string;
        readonly perClassCoverage?:
          | {
              readonly apexClassOrTriggerName: string;
              readonly apexClassOrTriggerId: string;
              readonly apexTestClassId: string;
              readonly apexTestMethodName: string;
              readonly numLinesCovered: number;
              readonly numLinesUncovered: number;
              readonly percentage: string;
              readonly coverage?:
                | {
                    readonly coveredLines: number[];
                    readonly uncoveredLines: number[];
                  }
                | undefined;
            }[]
          | undefined;
        readonly diagnostic?:
          | {
              readonly lineNumber?: number | undefined;
              readonly columnNumber?: number | undefined;
              readonly exceptionMessage?: string | undefined;
              readonly compileProblem?: string | undefined;
              readonly exceptionStackTrace?: string | undefined;
              readonly className?: string | undefined;
            }
          | undefined;
        readonly category?: 'Apex' | 'Flow' | undefined;
      }[];
      readonly setup?:
        | {
            readonly id?: string | undefined;
            readonly stackTrace?: string | undefined;
            readonly message?: string | undefined;
            readonly asyncApexJobId?: string | undefined;
            readonly methodName: string;
            readonly apexLogId?: string | undefined;
            readonly apexClass: {
              readonly id?: string | undefined;
              readonly name: string;
              readonly namespacePrefix?: string | undefined;
              readonly fullName: string;
            };
            readonly testSetupTime: number;
            readonly testTimestamp?: string | undefined;
            readonly fullName: string;
            readonly diagnostic?:
              | {
                  readonly lineNumber?: number | undefined;
                  readonly columnNumber?: number | undefined;
                  readonly exceptionMessage?: string | undefined;
                  readonly compileProblem?: string | undefined;
                  readonly exceptionStackTrace?: string | undefined;
                  readonly className?: string | undefined;
                }
              | undefined;
          }[]
        | undefined;
      readonly codecoverage?:
        | {
            readonly apexId: string;
            readonly name: string;
            readonly type: 'ApexClass' | 'ApexTrigger';
            readonly numLinesCovered: number;
            readonly numLinesUncovered: number;
            readonly percentage: string;
            readonly coveredLines: number[];
            readonly uncoveredLines: number[];
          }[]
        | undefined;
    }
  | undefined,
  | DeclarationutilspathHelpers.NoDefaultOrgError
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError
  | Declarationsalesforcevscodeservicesv2.ConnectionError
  | Declarationsalesforceapexnodeeffect.ApexReportError
  | Declarationsalesforceapexnodeeffect.ApexOperationError
  | Declarationsalesforceapexnodeeffect.ApexResponseDecodeError
  | Declarationsalesforcevscodeservicesv2.UserCancellationError
  | DeclarationapexTestRunUtils.ApexTestRunError,
  | ExtensionProviderService
  | Declarationsalesforcevscodeservicesv2.TargetOrgRef
  | Declarationsalesforcevscodeservicesv2.WorkspaceService
  | Declarationsalesforcevscodeservicesv2.FsService
  | Declarationsalesforcevscodeservicesv2.SettingsService
  | Declarationsalesforcevscodeservicesv2.ChannelService
  | ApexTestRunCacheService
  | Declarationsalesforcevscodeservicesv2.ApexTestService
  | Declarationsalesforcevscodeservicesv2.NotificationModeService
  | DeclarationviewsapexTestTreeService.ApexTestTreeService
  | DeclarationviewsapexTestExecutionService.ApexTestExecutionService
  | Declarationsalesforcevscodeservicesv2.PromptService
> = Effect.fn('runSelectedTests')(function* (selection: ApexTestQuickPickItem) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const { promptService, channelService, executionName, appendEnded } = yield* getRunCommandContext();

  if (selection.type === 'Suite') {
    const members = yield* api.v2.services.ApexTestService.use(service => service.getTestsInSuite(selection.label));
    if (members.length === 0) {
      void window.showErrorMessage(nls.localize('apex_test_suite_empty_message_notification', selection.label));
      return yield* new api.v2.services.UserCancellationError({ message: 'User cancelled' });
    }
  }

  const { codeCoverage, concise, payload, outputDir } = yield* resolveRunInputs(
    cc => buildTestPayload(selection, cc),
    getTestResultsFolder()
  );

  const fullClassName = selection.fullClassName;
  if (selection.type === 'Class' && fullClassName) {
    yield* ApexTestRunCacheService.use(service => service.setCachedClassTestParam(fullClassName));
  }

  const progressLocation = yield* notificationMode.getProgressLocation(COMMAND);

  return yield* promptService.withCancellableProgressReporting(
    executionName,
    progressLocation
  )(progress =>
    runApexTests({
      payload,
      outputDir,
      codeCoverage,
      concise,
      telemetryTrigger: 'quickPick',
      progress
    }).pipe(
      Effect.tapError(() => appendEnded),
      Effect.tap(() => appendEnded),
      // Terminal notify on the success value, keyed on the run outcome (undefined result = soft failure:
      // timeout/no summary). Cancellation stays on the failure channel, so this tap never fires a bogus toast.
      Effect.tap(() => channelService.showChannel),
      Effect.tap(({ result, reportUri, outputFormat }) =>
        showRunOutcomeNotification(COMMAND, executionName, result, reportUri, outputFormat)
      ),
      Effect.map(({ result }) => result)
    )
  );
});

const buildTestPayload = (data: ApexTestQuickPickItem, codeCoverage: boolean): BuildAsyncPayloadOptions => ({
  ...Match.value(data).pipe(
    Match.when({ type: 'Class' }, item => ({
      testLevel: 'RunSpecifiedTests' as const,
      classNames: item.fullClassName
    })),
    Match.when({ type: 'Suite' }, item => ({ testLevel: 'RunSpecifiedTests' as const, suiteNames: item.label })),
    Match.when({ type: 'AllLocal' }, () => ({ testLevel: 'RunLocalTests' as const })),
    Match.when({ type: 'All' }, () => ({ testLevel: 'RunAllTestsInOrg' as const })),
    Match.exhaustive
  ),
  skipCodeCoverage: !codeCoverage
});
