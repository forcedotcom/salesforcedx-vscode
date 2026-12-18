/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ApexTestResultDataRaw } from '../tests/apiTypes.js';
import type { Connection } from '@salesforce/core';
import {
  ApexTestResultRunTime,
  FlowTestResultDiagnostics,
  selectFlowTestResultDiagnostics
} from '@salesforce/effect-schemas/api/toolingRest';
import * as Effect from 'effect/Effect';
import * as Iterable from 'effect/Iterable';
import { isNotNullish } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { QUERY_RECORD_LIMIT } from '../tests/constants.js';
import { elapsedMilliseconds } from '../utils/dateUtil.js';
import { getDiagnostic } from './diagnostics.js';
import { queryRecords } from './records.js';
import { ApexResponseDecodeError } from './schema/errors.js';
import { FlowTestResultRecordSchema } from './testTypes.js';

const FlowTestResultWithRunTime = FlowTestResultDiagnostics.pipe(
  Schema.fieldsAssign({ ApexTestResult: Schema.NullOr(ApexTestResultRunTime) })
);

type FlowTestQueryRow = typeof FlowTestResultRecordSchema.Type | typeof FlowTestResultWithRunTime.Type;
export type FlowTestResultRow = FlowTestQueryRow & { Result: NonNullable<FlowTestQueryRow['Result']> };

const hasOutcome = (row: FlowTestQueryRow): row is FlowTestResultRow => isNotNullish(row.Result);

export const queryFlowTestRows = Effect.fn('Apex.queryFlowTestRows')(function* (
  connection: Connection,
  queueItemIds: readonly string[],
  operation: string
) {
  if (queueItemIds.length === 0) return [];
  const supportsDiagnostics =
    selectFlowTestResultDiagnostics(Number(connection.getApiVersion()) || 0) === FlowTestResultDiagnostics;
  const extraFields = supportsDiagnostics
    ? ', FlowTestId, FlowDefinitionId, FlowVersionNumber, Error, FailedAssertions, ApexTestResult.RunTime'
    : '';
  return yield* Effect.forEach(
    Iterable.chunksOf(queueItemIds, QUERY_RECORD_LIMIT),
    chunk =>
      queryRecords<FlowTestQueryRow>({
        connection,
        operation,
        soql: `SELECT Id, ApexTestQueueItemId, Result, TestStartDateTime,TestEndDateTime, FlowTest.DeveloperName, FlowDefinition.DeveloperName, FlowDefinition.NamespacePrefix${extraFields} FROM FlowTestResult WHERE ApexTestQueueItemId IN (${chunk.map(id => `'${id}'`).join(',')})`,
        record: supportsDiagnostics ? FlowTestResultWithRunTime : FlowTestResultRecordSchema,
        tooling: true
      }).pipe(
        Effect.filterOrFail(
          (rows): rows is FlowTestResultRow[] => rows.every(hasOutcome),
          () => new ApexResponseDecodeError({ operation, message: 'Flow test result has no outcome' })
        )
      ),
    { concurrency: 'unbounded' }
  );
});

export const normalizeFlowTestRow = (row: FlowTestResultRow): ApexTestResultDataRaw => {
  const name = row.FlowDefinition?.DeveloperName ?? row.Id;
  const namespacePrefix = row.FlowDefinition?.NamespacePrefix;
  const methodName = row.FlowTest?.DeveloperName;
  const fullClassName = namespacePrefix ? `${namespacePrefix}.${name}` : name;
  const message = 'Error' in row ? [row.Error, row.FailedAssertions].filter(Boolean).join('\n') : undefined;
  const runTime = 'ApexTestResult' in row ? row.ApexTestResult?.RunTime : undefined;
  return {
    id: row.Id,
    queueItemId: row.ApexTestQueueItemId ?? undefined,
    methodName,
    outcome: row.Result === 'Error' ? 'Fail' : row.Result,
    apexClass: { name, ...(namespacePrefix ? { namespacePrefix } : {}), fullName: fullClassName },
    runTime: runTime ?? elapsedMilliseconds(row.TestStartDateTime ?? undefined, row.TestEndDateTime ?? undefined),
    ...(row.TestStartDateTime ? { testTimestamp: row.TestStartDateTime } : {}),
    fullName: methodName ? `${fullClassName}.${methodName}` : fullClassName,
    ...(message ? { message, diagnostic: getDiagnostic({ message }) } : {}),
    category: 'Flow'
  };
};
