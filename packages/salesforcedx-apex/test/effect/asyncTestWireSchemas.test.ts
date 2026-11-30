/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Either from 'effect/Either';
import * as Schema from 'effect/Schema';
import {
  ApexTestQueueItemRecordSchema,
  AsyncTestRunStatusSchema,
  AsyncTestRunSummarySchema,
  summariesSchema
} from '../../src/effect/schema/wire/asyncTests';
import {
  ApexTestResultQueryRecordSchema,
  ApexTestRunResultStatusSchema,
  FlowTestResultRecordSchema
} from '../../src/tests/types';

const summary = { Status: 'Completed', StartTime: '2026-11-28T10:00:00.000Z' };

describe('Tooling API asynchronous test wire contracts', () => {
  it.each(['Holding', 'Queued', 'Preparing', 'Processing', 'Aborted', 'Completed', 'Failed'])(
    'accepts documented run status %s',
    status => expect(Schema.is(AsyncTestRunStatusSchema)(status)).toBe(true)
  );

  it.each(['Passed', 'Skipped'])('keeps computed outcome %s out of wire statuses', status => {
    expect(Schema.is(AsyncTestRunStatusSchema)(status)).toBe(false);
    expect(Schema.is(ApexTestRunResultStatusSchema)(status)).toBe(true);
  });

  it('normalizes nullable user and timing fields without inventing zero times', () => {
    expect(
      Schema.decodeUnknownSync(AsyncTestRunSummarySchema)({
        ...summary,
        UserId: null,
        TestTime: null,
        TestSetupTime: null
      })
    ).toEqual(summary);
  });

  it.each(['TestTime', 'TestSetupTime'])('rejects fractional %s', field => {
    expect(
      Schema.decodeUnknownEither(AsyncTestRunSummarySchema)({ ...summary, [field]: 1.5 }).pipe(Either.isLeft)
    ).toBe(true);
  });

  it('requires selected non-nillable start time and enqueued class count', () => {
    expect(
      Schema.decodeUnknownEither(AsyncTestRunSummarySchema)({ Status: 'Queued', StartTime: null }).pipe(Either.isLeft)
    ).toBe(true);
    expect(
      Schema.decodeUnknownEither(summariesSchema)({ records: [{ Status: 'Queued', ClassesEnqueued: null }] }).pipe(
        Either.isLeft
      )
    ).toBe(true);
  });

  it('normalizes the nullable queue result reference while validating populated IDs', () => {
    const queue = { Id: '709000000000001AAA', Status: 'Queued', ApexClassId: null };
    expect(Schema.decodeUnknownSync(ApexTestQueueItemRecordSchema)({ ...queue, TestRunResultId: null })).toEqual(queue);
    expect(
      Schema.decodeUnknownEither(ApexTestQueueItemRecordSchema)({ ...queue, TestRunResultId: 'not-an-id' }).pipe(
        Either.isLeft
      )
    ).toBe(true);
  });

  it('accepts Flow Error outcomes and nullable completion timestamps', () => {
    const record = {
      Id: '2hU000000000001AAA',
      ApexTestQueueItemId: '709000000000001AAA',
      Result: 'Error',
      FlowTest: { DeveloperName: 'ExampleTest' },
      FlowDefinition: { DeveloperName: 'ExampleFlow', NamespacePrefix: null },
      TestStartDateTime: null,
      TestEndDateTime: null
    };
    expect(Schema.decodeUnknownSync(FlowTestResultRecordSchema)(record).Result).toBe('Error');
    expect(Schema.decodeUnknownSync(FlowTestResultRecordSchema)({ ...record, Result: null }).Result).toBeUndefined();
  });

  it('accepts nullable Apex method names and job references at the wire boundary', () => {
    expect(
      Schema.decodeUnknownSync(ApexTestResultQueryRecordSchema)({
        Id: '07M000000000001AAA',
        QueueItemId: '709000000000001AAA',
        MethodName: null,
        AsyncApexJobId: null,
        RunTime: null,
        ApexLogId: null,
        Outcome: 'CompileFail',
        ApexClass: { Name: 'ExampleTest' }
      })
    ).not.toHaveProperty('MethodName');
  });
});
