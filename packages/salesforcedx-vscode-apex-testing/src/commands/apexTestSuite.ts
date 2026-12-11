/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as DeclarationapexTestRunUtils from './apexTestRunUtils';
import type * as DeclarationtestDiscoverytestDiscovery from '../testDiscovery/testDiscovery';
import type * as DeclarationtestRunCacheapexTestRunCacheService from '../testRunCache/apexTestRunCacheService';
import type { ProgressAndSuccessCommandKey } from '../utils/notificationMode';
import type * as DeclarationutilspathHelpers from '../utils/pathHelpers';
import type * as DeclarationviewsapexTestExecutionService from '../views/apexTestExecutionService';
import type * as DeclarationviewsapexTestTreeService from '../views/apexTestTreeService';
import type * as Declarationsalesforceapexnodeeffect from '@salesforce/apex-node/effect';
import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import type * as DeclarationeffectCause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Order from 'effect/Order';
import { isUndefined, not } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as vscode from 'vscode';
import { nls } from '../messages';
import { messages, type MessageKey } from '../messages/i18n';
import { discoverTests } from '../testDiscovery/testDiscovery';
import { type ApexTestQuickPickItem } from '../utils/fileHelpers';
import { selectApexClasses } from '../utils/selectApexClasses';
import { getFullClassName, isFlowTest } from '../utils/toolingTestClassHelpers';
import { clearAllSuiteChildren, getTestController } from '../views/testController';
import { runSelectedTests } from './apexTestRun';

type ApexTestSuiteOptions = { suitename: string; tests: string[] };

const SuiteRow = Schema.Struct({ Id: Schema.String, TestSuiteName: Schema.String });
const MembershipRow = Schema.Struct({ Id: Schema.String, ApexClassId: Schema.String });
const ClassIdRow = Schema.Struct({
  Id: Schema.String,
  Name: Schema.String,
  NamespacePrefix: Schema.String.pipe(Schema.NullOr, Schema.optional)
});

const toolingRecords = <A, I>(soql: string, schema: Schema.Codec<A, I>) =>
  Effect.gen(function* () {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    const query = yield* api.v2.services.QueryService.use(service =>
      service.query({ soql, tooling: true }, Schema.Unknown)
    );
    return yield* query.records.pipe(Stream.filterMap(Schema.decodeUnknownResult(schema)), Stream.runCollect);
  });

class SuiteMembershipDeleteError extends Schema.TaggedError<SuiteMembershipDeleteError>()(
  'SuiteMembershipDeleteError',
  {
    message: Schema.String
  }
) {}

/** Sort by label, tie-break on fully-qualified name — case-insensitive so `zebraTest` doesn't follow every PascalCase name */
const byClassName = Order.combine(
  Order.mapInput(Order.String, (item: ApexTestQuickPickItem) => item.label.toLowerCase()),
  Order.mapInput(Order.String, (item: ApexTestQuickPickItem) => (item.fullClassName ?? '').toLowerCase())
);

const listApexClassItems = Effect.fn('apexTestSuite.listApexClassItems')(() =>
  discoverTests().pipe(
    Effect.map(result => result.classes),
    Effect.map(Arr.filter(not(isFlowTest))),
    Effect.map(
      Arr.map(
        (cls): ApexTestQuickPickItem => ({
          label: cls.name,
          description: Option.getOrUndefined(cls.namespacePrefix),
          type: 'Class',
          fullClassName: getFullClassName(cls)
        })
      )
    ),
    Effect.map(Arr.sortBy(byClassName))
  )
);

const listApexTestSuiteItems = Effect.fn('apexTestSuite.listApexTestSuiteItems')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  // Query directly to get the correctly-cased Id field (retrieveAllSuites types it as lowercase `id`)
  const result = yield* toolingRecords('SELECT Id, TestSuiteName FROM ApexTestSuite', SuiteRow);

  if (result.length === 0) {
    void vscode.window.showInformationMessage(nls.localize('apex_test_suite_no_suites_message'));
    return yield* new api.v2.services.UserCancellationError({ message: 'User cancelled' });
  }

  return result.map(
    (testSuite): ApexTestQuickPickItem => ({
      label: testSuite.TestSuiteName,
      description: testSuite.Id,
      type: 'Suite'
    })
  );
});

/** Retrieve available Apex classes and prompt for the suite's selection. */
const gatherApexClasses = Effect.fn('apexTestSuite.gatherApexClasses')(function* (
  command: ProgressAndSuccessCommandKey
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  return yield* Effect.all({
    promptService: api.v2.services.PromptService,
    progressLocation: api.v2.services.NotificationModeService.use(service => service.getProgressLocation(command))
  }).pipe(
    Effect.flatMap(({ promptService, progressLocation }) =>
      listApexClassItems().pipe(
        promptService.withCancellableProgress(nls.localize('retrieving_tests_message'), progressLocation)
      )
    ),
    Effect.flatMap(selectApexClasses)
  );
});

/** QuickPickItem with optional membership ID and picked state for editing. */
type EditableSuiteClassItem = ApexTestQuickPickItem & { membershipId?: string; picked: boolean };

/** Gather suite options for creating a new suite. */
const gatherCreateOptions = Effect.fn('apexTestSuite.gatherCreateOptions')(function* () {
  return yield* Effect.all({
    suitename: Effect.flatMap(ExtensionProviderService, provider => provider.getServicesApi).pipe(
      Effect.flatMap(api => api.v2.services.PromptService),
      Effect.flatMap(promptService =>
        Effect.flatMap(
          Effect.promise(() =>
            vscode.window.showInputBox({ prompt: nls.localize('apex_test_suite_name_input_prompt') })
          ),
          value => promptService.considerUndefinedAsCancellation(value)
        )
      )
    ),
    tests: gatherApexClasses(messages.apex_test_suite_create_text)
  });
});

/** Gather edit options: pick suite, show all classes with current members pre-checked. Returns diff to apply. */
const gatherEditOptions = Effect.fn('apexTestSuite.gatherEditOptions')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;

  // Pick the suite
  const testSuite = yield* listApexTestSuiteItems().pipe(
    Effect.flatMap(quickPickItems =>
      Effect.promise(() => vscode.window.showQuickPick<ApexTestQuickPickItem>(quickPickItems))
    ),
    Effect.flatMap(value => promptService.considerUndefinedAsCancellation(value))
  );

  const suitename = testSuite.label;

  // Fetch current membership AND all available classes in parallel, then ApexClass ids for those names.
  // Use cls.label (= ApexClass.Name, without namespace) not fullClassName — the Name column never contains the namespace prefix.
  // Membership map is ApexClassId -> membership Id. Class map is qualified name -> ApexClass Id.
  const editableItems: EditableSuiteClassItem[] = yield* Effect.all(
    {
      membershipByClassId: toolingRecords(
        `SELECT Id, ApexClassId FROM TestSuiteMembership WHERE ApexTestSuiteId = '${(testSuite.description ?? '').replaceAll("'", "''")}'`,
        MembershipRow
      ).pipe(Effect.map(rows => new Map(rows.map(row => [row.ApexClassId, row.Id])))),
      classes: api.v2.services.NotificationModeService.use(service =>
        service
          .getProgressLocation(messages.apex_test_suite_edit_text)
          .pipe(
            Effect.flatMap(progressLocation =>
              listApexClassItems().pipe(
                promptService.withCancellableProgress(nls.localize('retrieving_tests_message'), progressLocation)
              )
            )
          )
      )
    },
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.flatMap(({ membershipByClassId, classes }) =>
      Effect.map(
        toolingRecords(
          `SELECT Id, Name, NamespacePrefix FROM ApexClass WHERE Name IN (${classes
            .map(cls => `'${cls.label.replaceAll("'", "''")}'`)
            .join(',')})`,
          ClassIdRow
        ),
        classRows => {
          const classIdByQualifiedName = new Map(
            classRows.map(row => [row.NamespacePrefix ? `${row.NamespacePrefix}.${row.Name}` : row.Name, row.Id])
          );
          return classes.map((cls): EditableSuiteClassItem => {
            const classId = classIdByQualifiedName.get(cls.fullClassName ?? cls.label);
            const membershipId = classId ? membershipByClassId.get(classId) : undefined;
            return {
              ...cls,
              membershipId,
              picked: !!membershipId
            };
          });
        }
      )
    )
  );

  // Show multi-select quick pick
  const selection = yield* Effect.promise(() =>
    vscode.window.showQuickPick<EditableSuiteClassItem>(editableItems, { canPickMany: true })
  );
  // undefined means dismissed (click outside / Escape) — cancel without modifying the suite
  if (isUndefined(selection)) {
    return yield* new api.v2.services.UserCancellationError({ message: 'User cancelled' });
  }
  // Diff: newly checked → add, unchecked → remove.
  // Key on fullClassName/label (unique per class), NOT description (namespace prefix — empty for all local classes,
  // which would make every class appear "selected" and prevent any removals).
  const currentMembers = editableItems.filter(item => item.membershipId);
  const sameClass = (left: EditableSuiteClassItem, right: EditableSuiteClassItem) =>
    (left.fullClassName ?? left.label) === (right.fullClassName ?? right.label);
  const differenceByClassName = Arr.differenceWith(sameClass);
  const toAdd = differenceByClassName(selection, currentMembers).map(item => item.fullClassName ?? item.label);
  const toRemove = differenceByClassName(currentMembers, selection).map(item => item.membershipId!);

  return { suitename, toAdd, toRemove };
});

/** Build (or extend) a suite through services, with cancellable progress + completion sentinel. */
const buildSuite = Effect.fn('apexTestSuite.buildSuite')(function* (
  options: ApexTestSuiteOptions,
  executionNameKey: MessageKey,
  command: ProgressAndSuccessCommandKey
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channelService = yield* api.v2.services.ChannelService;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const executionName = nls.localize(executionNameKey);
  // e2e specs gate completion on the `Ended SFDX: …` channel sentinel
  const appendEnded = channelService.appendToChannel(`Ended ${executionName}`);

  yield* Effect.all({
    promptService: api.v2.services.PromptService,
    progressLocation: notificationMode.getProgressLocation(command),
    apexTests: api.v2.services.ApexTestService
  }).pipe(
    Effect.flatMap(({ promptService, progressLocation, apexTests }) =>
      apexTests.buildSuite(options.suitename, options.tests).pipe(
        Effect.tapError(() => appendEnded),
        Effect.tap(() => appendEnded),
        promptService.withCancellableProgress(executionName, progressLocation)
      )
    )
  );

  yield* channelService.showChannel;
  yield* notificationMode.showSuccessNotification(
    command,
    nls.localize('apex_test_successful_execution_message', executionName)
  );

  // Clear all suite children so they re-query from org instead of using stale local files, then refresh
  clearAllSuiteChildren();
  yield* Effect.promise(() => getTestController().refresh());
});

/** Apply suite edits: add new classes and/or remove existing ones, then refresh. */
const applyEdits = Effect.fn('apexTestSuite.applyEdits')(function* (
  suitename: string,
  toAdd: string[],
  toRemove: string[]
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channelService = yield* api.v2.services.ChannelService;
  const notificationMode = yield* api.v2.services.NotificationModeService;
  const executionName = nls.localize('apex_test_suite_edit_text');
  const appendEnded = channelService.appendToChannel(`Ended ${executionName}`);

  const connection = yield* api.v2.services.ConnectionService.use(service => service.getConnection());
  yield* Effect.all({
    promptService: api.v2.services.PromptService,
    progressLocation: notificationMode.getProgressLocation(messages.apex_test_suite_edit_text)
  }).pipe(
    Effect.flatMap(({ promptService, progressLocation }) =>
      Effect.all(
        [
          toAdd.length > 0
            ? api.v2.services.ApexTestService.use(service => service.buildSuite(suitename, toAdd))
            : Effect.void,
          toRemove.length > 0
            ? Effect.flatMap(
                Effect.tryPromise(() =>
                  Promise.all(toRemove.map(id => connection.tooling.delete('TestSuiteMembership', id)))
                ),
                results => {
                  const failures = results.filter(result => !result.success);
                  return failures.length > 0
                    ? Effect.fail(
                        new SuiteMembershipDeleteError({
                          message: nls.localize('apex_test_suite_membership_delete_failed_message', failures.length)
                        })
                      )
                    : Effect.succeed(results);
                }
              )
            : Effect.void
        ],
        { concurrency: 'unbounded' }
      ).pipe(
        Effect.tapError(() => appendEnded),
        Effect.tap(() => appendEnded),
        promptService.withCancellableProgress(executionName, progressLocation)
      )
    )
  );

  yield* channelService.showChannel;
  yield* notificationMode.showSuccessNotification(
    messages.apex_test_suite_edit_text,
    nls.localize('apex_test_successful_execution_message', executionName)
  );

  // Clear all suite children so they re-query from org instead of using stale local files, then refresh
  clearAllSuiteChildren();
  yield* Effect.promise(() => getTestController().refresh());
});

export const apexTestSuiteEdit: () => Effect.Effect<
  void,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | Schema.SchemaError
  | Declarationsalesforcevscodeservicesv2.NoWorkspaceOpenError
  | DeclarationeffectCause.UnknownError
  | Declarationsalesforcevscodeservicesv2.SettingsError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateConfigAggregatorError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateAuthInfoError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateConnectionError
  | Declarationsalesforcevscodeservicesv2.NoTargetOrgConfiguredError
  | Declarationsalesforcevscodeservicesv2.AccessTokenExpiredError
  | Declarationsalesforcevscodeservicesv2.FieldError
  | Declarationsalesforcevscodeservicesv2.SoqlError
  | Declarationsalesforcevscodeservicesv2.InactiveOrgOperationError
  | Declarationsalesforceapexnodeeffect.ApexOperationError
  | Declarationsalesforceapexnodeeffect.ApexResponseDecodeError
  | Declarationsalesforceapexnodeeffect.ApexToolingMutationError
  | DeclarationtestDiscoverytestDiscovery.TestDiscoveryFetchError
  | Declarationsalesforcevscodeservicesv2.FailedToResolveSfProjectError
  | Declarationsalesforcevscodeservicesv2.UserCancellationError
  | SuiteMembershipDeleteError,
  | ExtensionProviderService
  | Declarationsalesforcevscodeservicesv2.ChannelService
  | Declarationsalesforcevscodeservicesv2.QueryService
  | Declarationsalesforcevscodeservicesv2.ApexTestService
  | Declarationsalesforcevscodeservicesv2.NotificationModeService
  | Declarationsalesforcevscodeservicesv2.ConnectionService
  | Declarationsalesforcevscodeservicesv2.ProjectService
  | Declarationsalesforcevscodeservicesv2.PromptService
> = Effect.fn('apexTestSuiteEdit')(function* () {
  yield* Effect.flatMap(ExtensionProviderService, provider => provider.getServicesApi).pipe(
    Effect.flatMap(api => api.v2.services.ProjectService.use(service => service.getSfProject()))
  );
  yield* gatherEditOptions().pipe(
    Effect.flatMap(({ suitename, toAdd, toRemove }) => applyEdits(suitename, toAdd, toRemove))
  );
});

export const apexTestSuiteCreate: () => Effect.Effect<
  void,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | Schema.SchemaError
  | Declarationsalesforcevscodeservicesv2.NoWorkspaceOpenError
  | Declarationsalesforcevscodeservicesv2.SettingsError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateConfigAggregatorError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateAuthInfoError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateConnectionError
  | Declarationsalesforcevscodeservicesv2.NoTargetOrgConfiguredError
  | Declarationsalesforcevscodeservicesv2.AccessTokenExpiredError
  | Declarationsalesforceapexnodeeffect.ApexOperationError
  | Declarationsalesforceapexnodeeffect.ApexResponseDecodeError
  | Declarationsalesforceapexnodeeffect.ApexToolingMutationError
  | DeclarationtestDiscoverytestDiscovery.TestDiscoveryFetchError
  | Declarationsalesforcevscodeservicesv2.FailedToResolveSfProjectError
  | Declarationsalesforcevscodeservicesv2.UserCancellationError,
  | ExtensionProviderService
  | Declarationsalesforcevscodeservicesv2.ChannelService
  | Declarationsalesforcevscodeservicesv2.ApexTestService
  | Declarationsalesforcevscodeservicesv2.NotificationModeService
  | Declarationsalesforcevscodeservicesv2.ConnectionService
  | Declarationsalesforcevscodeservicesv2.ProjectService
  | Declarationsalesforcevscodeservicesv2.PromptService
> = Effect.fn('apexTestSuiteCreate')(function* () {
  yield* Effect.flatMap(ExtensionProviderService, provider => provider.getServicesApi).pipe(
    Effect.flatMap(api => api.v2.services.ProjectService.use(service => service.getSfProject()))
  );
  yield* gatherCreateOptions().pipe(
    Effect.flatMap(options => buildSuite(options, 'apex_test_suite_create_text', messages.apex_test_suite_create_text))
  );
});

export const apexTestSuiteRun: () => Effect.Effect<
  void,
  | DeclarationutilspathHelpers.NoDefaultOrgError
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | Schema.SchemaError
  | Declarationsalesforcevscodeservicesv2.NoWorkspaceOpenError
  | DeclarationeffectCause.UnknownError
  | Declarationsalesforcevscodeservicesv2.SettingsError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateConfigAggregatorError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateAuthInfoError
  | Declarationsalesforcevscodeservicesv2.FailedToCreateConnectionError
  | Declarationsalesforcevscodeservicesv2.NoTargetOrgConfiguredError
  | Declarationsalesforcevscodeservicesv2.AccessTokenExpiredError
  | Declarationsalesforcevscodeservicesv2.FieldError
  | Declarationsalesforcevscodeservicesv2.SoqlError
  | Declarationsalesforcevscodeservicesv2.InactiveOrgOperationError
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
  | Declarationsalesforcevscodeservicesv2.QueryService
  | DeclarationtestRunCacheapexTestRunCacheService.ApexTestRunCacheService
  | Declarationsalesforcevscodeservicesv2.ApexTestService
  | Declarationsalesforcevscodeservicesv2.NotificationModeService
  | DeclarationviewsapexTestTreeService.ApexTestTreeService
  | DeclarationviewsapexTestExecutionService.ApexTestExecutionService
  | Declarationsalesforcevscodeservicesv2.ProjectService
  | Declarationsalesforcevscodeservicesv2.PromptService
> = Effect.fn('apexTestSuiteRun')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* api.v2.services.ProjectService.use(service => service.getSfProject());
  yield* Effect.all({
    promptService: api.v2.services.PromptService,
    quickPickItems: listApexTestSuiteItems()
  }).pipe(
    Effect.flatMap(({ promptService, quickPickItems }) =>
      Effect.flatMap(
        Effect.promise(() => vscode.window.showQuickPick<ApexTestQuickPickItem>(quickPickItems)),
        value => promptService.considerUndefinedAsCancellation(value)
      )
    ),
    Effect.flatMap(selection => runSelectedTests(selection))
  );
});
