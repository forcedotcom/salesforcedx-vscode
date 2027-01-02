/*
 * Copyright (c) 2027, salesforce.com, inc.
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

  it('exports tight Salesforce ID and coverage constraints', () => {
    expect(publicSchema.$defs.ApexClassId).toMatchObject({
      type: 'string',
      pattern: '^01p[a-zA-Z0-9]{12}([A-Z0-9]{3})?$'
    });
    expect(publicSchema.$defs.ApexTriggerId).toMatchObject({
      type: 'string',
      pattern: '^01q[a-zA-Z0-9]{12}([A-Z0-9]{3})?$'
    });
    expect(publicSchema.$defs.AsyncApexJobId).toMatchObject({
      type: 'string',
      pattern: '^707[a-zA-Z0-9]{12}([A-Z0-9]{3})?$'
    });
    expect(publicSchema.$defs.CoverageLineCount).toMatchObject({ type: 'integer', minimum: 0 });
    expect(publicSchema.$defs.ApexCodeCoverageRecord.properties).toMatchObject({
      ApexTestClassId: { $ref: '#/$defs/ApexClassId' },
      NumLinesCovered: { $ref: '#/$defs/CoverageLineCount' },
      NumLinesUncovered: { $ref: '#/$defs/CoverageLineCount' }
    });
  });

  it('exports the target major-version runtime symbols', () => {
    expect(Object.keys(publicApi).toSorted()).toEqual([
      'CancellationTokenSource',
      'CoverageReporter',
      'DefaultReportOptions',
      'DefaultWatermarks',
      'ExecuteService',
      'LOG_CATEGORIES',
      'LOG_CATEGORY_LEVELS',
      'LOG_TYPES',
      'LogService',
      'TestService',
      'formatHuman',
      'formatJUnit',
      'formatTap'
    ]);
  });

  it('exports the Effect foundation from its isolated entry point', () => {
    expect(Object.keys(effectApi).toSorted()).toEqual([
      'AggregateCodeCoverageResultSchema',
      'ApexClassId',
      'ApexCodeCoverageAggregateRecordSchema',
      'ApexCodeCoverageAggregateSchema',
      'ApexCodeCoverageRecordSchema',
      'ApexCodeCoverageSchema',
      'ApexCompileError',
      'ApexDiagnosticSchema',
      'ApexLogBodyFetchError',
      'ApexLogId',
      'ApexLogListItem',
      'ApexLogQueryError',
      'ApexLogRecordSchema',
      'ApexLogResultSchema',
      'ApexLogWithBodySchema',
      'ApexOperationError',
      'ApexOrgWideCoverageSchema',
      'ApexReportError',
      'ApexRequestError',
      'ApexResponseDecodeError',
      'ApexRuntimeError',
      'ApexTestOutcomeSchema',
      'ApexTestQueueItemId',
      'ApexTestResultDataRawSchema',
      'ApexTestResultDataSchema',
      'ApexTestResultId',
      'ApexTestSetupDataSchema',
      'ApexTestSuiteId',
      'ApexTestSuiteWrites',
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
      'DebugCategorySchema',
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
      'FlowTestResultId',
      'InvalidSessionError',
      'IstanbulReports',
      'ListLogsOptionsSchema',
      'LogCategoryLevel',
      'LogCategorySchema',
      'LogStreamEventSchema',
      'LogTypeSchema',
      'OrgId',
      'PartialResultFilesError',
      'PerClassCoverageSchema',
      'SalesforceId',
      'SyncTestConfigurationSchema',
      'SyncTestResultSchema',
      'TestItemSchema',
      'TestResultRawSchema',
      'TestResultSchema',
      'TestRunId',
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
      'buildSuiteWith',
      'buildSyncPayload',
      'causeMessage',
      'changeTraceFlagDebugLevel',
      'createDebugLevel',
      'createRecord',
      'createTraceFlag',
      'debugLevelCreateFields',
      'debugLevelUpdateFields',
      'deleteDebugLevel',
      'deleteRecord',
      'deleteTraceFlag',
      'ensureTraceFlag',
      'ensureTraceFlagForExisting',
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
      'makeQueryPageRequest',
      'readAsyncTestResults',
      'retrieveAllSuites',
      'retrieveSuiteId',
      'runTestAsynchronous',
      'runTestSynchronous',
      'streamLogs',
      'traceFlagCreateFields',
      'traceFlagExpirationDate',
      'traceFlagUpdateFields',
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
      },
      './effect/node': {
        types: './out/src/effect/nodeFileOutputLayer.d.ts',
        default: './out/src/effect/nodeFileOutputLayer.js'
      },
      './effect/testServiceWithFileOutput': {
        types: './out/src/effect/testServiceWithFileOutput.d.ts',
        default: './out/src/effect/testServiceWithFileOutput.js'
      },
      './reporters/formatDuration': {
        types: './out/src/reporters/formatDuration.d.ts',
        default: './out/src/reporters/formatDuration.js'
      }
    });
  });
});
