/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as publicApi from '../../src';
import * as effectApi from '../../src/effect';
import * as packageJson from '../../package.json';
import * as publicSchema from '../../schemas/public-api.schema.json';

describe('@salesforce/apex-node public API', () => {
  it.each([
    ['TestItem', ['className', 'classId', 'testMethods']],
    ['SyncTestConfiguration', ['tests', 'classNames', 'testLevel', 'maxFailedTests']],
    ['BuildSyncPayloadOptions', ['tests', 'classNames', 'testLevel', 'category']]
  ] as const)('preserves %s field definitions when exporting refinements to JSON Schema', (name, fields) => {
    expect(publicSchema.$defs[name]).toMatchObject({
      type: 'object',
      properties: Object.fromEntries(fields.map(field => [field, expect.anything()]))
    });
  });

  it('exports the target major-version runtime symbols', () => {
    const coRepoOnlySymbols = new Set(['MarkdownTextFormatTransformer']);
    const supportedSymbols = Object.keys(publicApi).filter(symbol => !coRepoOnlySymbols.has(symbol));

    expect(supportedSymbols.sort()).toEqual([
      'ApexClassId',
      'ApexLogId',
      'ApexTestSuiteId',
      'ApexTriggerId',
      'CancellationTokenSource',
      'CoverageReporter',
      'DefaultReportOptions',
      'DefaultWatermarks',
      'ExecuteService',
      'LogService',
      'NodeFileOutputLayer',
      'ResultFormat',
      'ResultFormatSchema',
      'SalesforceId',
      'TestLevel',
      'TestLevelSchema',
      'TestRunId',
      'TestService',
      'TraceFlagEntityId',
      'UserId',
      'formatHuman',
      'formatJUnit',
      'formatTap',
      'readAsyncTestResults'
    ]);
  });

  it('exports the Effect foundation from its isolated entry point', () => {
    expect(Object.keys(effectApi).sort()).toEqual([
      'AggregateCodeCoverageResultSchema',
      'ApexClassId',
      'ApexCodeCoverageAggregateRecordSchema',
      'ApexCodeCoverageAggregateSchema',
      'ApexCodeCoverageRecordSchema',
      'ApexCodeCoverageSchema',
      'ApexCompileError',
      'ApexDiagnosticSchema',
      'ApexLogBodyFetchError',
      'ApexLogQueryError',
      'ApexLogRecordSchema',
      'ApexLogResultSchema',
      'ApexLogWithBodySchema',
      'ApexOperationError',
      'ApexOrgWideCoverageSchema',
      'ApexReportError',
      'ApexResponseDecodeError',
      'ApexRuntimeError',
      'ApexTestResultDataRawSchema',
      'ApexTestResultDataSchema',
      'ApexTestResultOutcomeSchema',
      'ApexTestSetupDataSchema',
      'ApexTestSuiteId',
      'ApexToolingMutationError',
      'ApexTriggerId',
      'AsyncTestOptionsSchema',
      'AsyncTestProgressSchema',
      'AsyncTestResultSchema',
      'AsyncTestRunEventSchema',
      'BuildAsyncPayloadOptionsSchema',
      'BuildSyncPayloadOptionsSchema',
      'CodeCoverageResultSchema',
      'CreateDebugLevelSchema',
      'DebugLevelId',
      'DebugLevelRecordSchema',
      'DefaultReportOptions',
      'DefaultWatermarks',
      'EffectApexLogGetOptionsSchema',
      'ExecuteAnonymousOptionsSchema',
      'ExecuteAnonymousOutcomeSchema',
      'FileOutput',
      'FileOutputError',
      'FileOutputLayer',
      'IstanbulReports',
      'ListLogsOptionsSchema',
      'LogCategoryLevel',
      'LogStreamEventSchema',
      'NodeFileOutput',
      'PartialResultFilesError',
      'PerClassCoverageSchema',
      'QueryPageSchema',
      'SalesforceId',
      'SyncTestConfigurationSchema',
      'SyncTestResultSchema',
      'TestItemSchema',
      'TestResultRawSchema',
      'TestResultSchema',
      'TestSuiteMembershipSchema',
      'TestSuiteSchema',
      'TraceFlagEntityId',
      'TraceFlagForEntitySchema',
      'TraceFlagId',
      'TraceFlagLogType',
      'TraceFlagRecordSchema',
      'UpdateDebugLevelSchema',
      'UserId',
      'buildAsyncPayload',
      'buildCoverageMap',
      'buildSuite',
      'buildSyncPayload',
      'causeMessage',
      'changeTraceFlagDebugLevel',
      'createDebugLevel',
      'createRecord',
      'createTraceFlag',
      'deleteDebugLevel',
      'deleteRecord',
      'deleteTraceFlag',
      'ensureTraceFlag',
      'executeAnonymous',
      'extendTraceFlag',
      'findDebugLevel',
      'formatHumanReport',
      'formatJUnitReport',
      'formatMarkdownTextReport',
      'formatMarkdownTextReportStream',
      'formatSyncResults',
      'formatTapReport',
      'generateCoverageReports',
      'getAggregateCodeCoverage',
      'getDebugLevels',
      'getDiagnostic',
      'getLogBody',
      'getLogRecords',
      'getLogs',
      'getOrCreateDebugLevel',
      'getOrgWideCoverage',
      'getPerClassCodeCoverage',
      'getTestsInSuite',
      'getTraceFlagForEntity',
      'getTraceFlags',
      'listLogs',
      'retrieveAllSuites',
      'retrieveSuiteId',
      'runTestAsynchronous',
      'runTestSynchronous',
      'streamLogs',
      'traceFlagExpirationDate',
      'transformTestResult',
      'updateDebugLevel',
      'updateRecord',
      'updateTraceFlag',
      'writeResultFiles'
    ]);
  });

  it('restricts consumers to the target major-version package entry points', () => {
    expect(packageJson.exports).toEqual({
      '.': {
        types: './out/src/index.d.ts',
        default: './out/src/index.js'
      },
      './effect': {
        types: './out/src/effect/index.d.ts',
        default: './out/src/effect/index.js'
      }
    });
  });
});
