/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';
import { ApexTestQueueItemRecordSchema, summariesSchema } from '../../src/effect/schema/wire/asyncTests';
import {
  ApexCodeCoverageAggregateRecordSchema,
  ApexCodeCoverageAggregateSchema,
  ApexCodeCoverageRecordSchema,
  ApexCodeCoverageSchema,
  ApexOrgWideCoverageSchema
} from '../../src/effect/schema/wire/coverage';
import { ApexTestResultQueryRecordSchema, FlowTestResultRecordSchema } from '../../src/effect/testTypes';

const queueId = '709000000000001678';
const classId = '01p000000000001';

describe('selected Tooling fields', () => {
  const queueItem = { Id: queueId, Status: 'Holding', ApexClassId: null, TestRunResultId: null };
  const decodeQueueItem = Schema.decodeUnknownSync(ApexTestQueueItemRecordSchema);
  it('accepts Holding, keeps a null class relationship and omits a null run result reference', () => {
    expect(decodeQueueItem(queueItem)).toEqual({ Id: queueId, Status: 'Holding', ApexClassId: null });
    expect(() =>
      Schema.decodeUnknownSync(summariesSchema)({
        totalSize: 1,
        done: true,
        records: [{ Status: 'Holding', ClassesEnqueued: 1 }]
      })
    ).toThrow();
  });

  it.each([
    { ...queueItem, Status: undefined },
    { ...queueItem, Status: null },
    { ...queueItem, Status: 'Unknown' },
    { ...queueItem, Id: '709000000000001abc' },
    { ...queueItem, Id: classId },
    { ...queueItem, ApexClassId: queueId },
    { ...queueItem, TestRunResultId: '05m000000000001abc' }
  ])('rejects an invalid queue projection %j', row => expect(() => decodeQueueItem(row)).toThrow());

  const apexResult = {
    Id: '07M000000000001',
    QueueItemId: queueId,
    RunTime: null,
    Outcome: 'Pass',
    Message: null,
    ApexLogId: null,
    ApexClass: { Id: classId, Name: 'Example', NamespacePrefix: null }
  };
  const decodeApexResult = Schema.decodeUnknownSync(ApexTestResultQueryRecordSchema);
  it('accepts the ApexClass relationship and does not require IsTestSetup or StackTrace', () => {
    expect(decodeApexResult(apexResult)).toEqual(apexResult);
  });
  it.each([
    { ...apexResult, Message: 1 },
    { ...apexResult, Outcome: null },
    { ...apexResult, QueueItemId: null },
    { ...apexResult, IsTestSetup: null },
    { ...apexResult, ApexLogId: queueId },
    { ...apexResult, RunTime: 1.5 }
  ])('rejects an invalid Apex result projection %j', row => expect(() => decodeApexResult(row)).toThrow());

  const flowResult = {
    Id: '2hU000000000001',
    ApexTestQueueItemId: queueId,
    FlowTest: { DeveloperName: 'Test' },
    FlowDefinition: { DeveloperName: 'Flow' }
  };
  const decodeFlowResult = Schema.decodeUnknownSync(FlowTestResultRecordSchema);
  it('keeps Flow relationships and normalizes absent or null result values', () => {
    expect(decodeFlowResult(flowResult)).toEqual(flowResult);
    expect(decodeFlowResult({ ...flowResult, Result: null })).toEqual(flowResult);
    expect(decodeFlowResult({ ...flowResult, Result: 'Error' })).toEqual({ ...flowResult, Result: 'Error' });
    expect(() => decodeFlowResult({ ...flowResult, Result: 'Unknown' })).toThrow();
  });
});

describe('coverage projections', () => {
  const aggregate = {
    ApexClassOrTrigger: { Id: classId, Name: 'Example' },
    NumLinesCovered: 2,
    NumLinesUncovered: 0
  };
  const perTest = { ...aggregate, ApexTestClassId: classId, TestMethodName: 'exampleTest' };
  const coverage = { coveredLines: [2, 3], uncoveredLines: [], namespace: 'acme' };
  const decodeAggregate = Schema.decodeUnknownSync(ApexCodeCoverageAggregateRecordSchema);
  const decodePerTest = Schema.decodeUnknownSync(ApexCodeCoverageRecordSchema);

  it('requires line detail for aggregate coverage only', () => {
    expect(decodePerTest(perTest)).toEqual(perTest);
    expect(decodeAggregate({ ...aggregate, Coverage: coverage })).toEqual({ ...aggregate, Coverage: coverage });
    expect(() => decodeAggregate(aggregate)).toThrow();
    expect(() => decodePerTest({ ...perTest, Coverage: null })).toThrow();
  });

  it('requires a continuation URL for an unfinished aggregate coverage page', () => {
    const decode = Schema.decodeUnknownSync(ApexCodeCoverageAggregateSchema);
    const page = { totalSize: 1, done: false, records: [{ ...aggregate, Coverage: coverage }] };
    expect(() => decode(page)).toThrow();
    expect(decode({ ...page, nextRecordsUrl: '/next' })).toEqual({ ...page, nextRecordsUrl: '/next' });
  });

  it('uses the shared query envelope for per-test and org-wide coverage pages', () => {
    const perTestPage = {
      totalSize: 1,
      done: false,
      records: [
        {
          ...perTest,
          NumLinesCovered: 2,
          NumLinesUncovered: 0,
          Coverage: coverage
        }
      ]
    };
    expect(() => Schema.decodeUnknownSync(ApexCodeCoverageSchema)(perTestPage)).toThrow();
    expect(
      Schema.decodeUnknownSync(ApexCodeCoverageSchema)({ ...perTestPage, nextRecordsUrl: '/next' }).nextRecordsUrl
    ).toBe('/next');

    const orgWidePage = { totalSize: 1, done: false, records: [{ PercentCovered: 67 }] };
    expect(() => Schema.decodeUnknownSync(ApexOrgWideCoverageSchema)(orgWidePage)).toThrow();
    expect(
      Schema.decodeUnknownSync(ApexOrgWideCoverageSchema)({ ...orgWidePage, nextRecordsUrl: '/next' }).records
    ).toEqual([{ PercentCovered: 67 }]);
    expect(
      Schema.decodeUnknownSync(ApexOrgWideCoverageSchema)({
        totalSize: 1,
        done: true,
        records: [{ PercentCovered: '67' }]
      }).records
    ).toEqual([{ PercentCovered: 67 }]);
  });

  it('preserves the optional coverage namespace', () => {
    expect(decodeAggregate({ ...aggregate, Coverage: { ...coverage, namespace: undefined } })).toEqual({
      ...aggregate,
      Coverage: { ...coverage, namespace: undefined }
    });
  });

  it.each([0, -1, 1.5, Infinity])('rejects invalid line number %s', line => {
    expect(() => decodeAggregate({ ...aggregate, Coverage: { ...coverage, coveredLines: [line] } })).toThrow();
  });

  it.each([undefined, null, 1])('rejects invalid test method name %s', TestMethodName => {
    expect(() => decodePerTest({ ...perTest, TestMethodName })).toThrow();
  });
});
