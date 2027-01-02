/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ApexTestResultDataRaw, TestResultRaw } from '../tests/apiTypes.js';
import type { CoveredFlowElement, PerTestFlowCoverage } from './schema/flowCoverage.js';
import type { Connection } from '@salesforce/core';
import {
  Flow,
  FlowElementTestCoverage,
  FlowTest,
  FlowTestCoverage,
  selectFlowTestCoverage
} from '@salesforce/effect-schemas/api/toolingRest';
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Iterable from 'effect/Iterable';
import { isNotNull, isNotUndefined, isUndefined } from 'effect/Predicate';
import type * as Schema from 'effect/Schema';
import { QUERY_RECORD_LIMIT } from '../tests/constants.js';
import { type FlowTestResultRow } from './flowTestResults.js';
import { queryRecords } from './records.js';
import { calculatePercentage } from './testResults.js';

type FlowTestRun = { startTime?: number } | { rows: readonly FlowTestResultRow[] };
type CoverageRow = {
  row?: FlowTestCoverage;
  versionNumber?: number;
  startTime?: number;
};

const queryByValues =
  <A>(connection: Connection, record: Schema.ConstraintDecoder<A, never>, query: string) =>
  (values: Iterable<string>) =>
    Effect.forEach(
      Iterable.chunksOf(new Set(values), QUERY_RECORD_LIMIT),
      chunk =>
        queryRecords({
          connection,
          operation: 'getFlowCoverage',
          soql: `${query} (${chunk.map(value => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`).join(',')})`,
          record,
          tooling: true
        }),
      { concurrency: 'unbounded' }
    ).pipe(Effect.map(chunks => chunks.flat()));

const versionQuery =
  'SELECT Id, DefinitionId, VersionNumber, Definition.DeveloperName, Definition.NamespacePrefix FROM Flow';
const coverageQuery =
  'SELECT FlowTestId, FlowVersionId, NumElementsCovered, NumElementsNotCovered, IsStale, LastModifiedDate FROM FlowTestCoverage WHERE ApexTestClassId = null AND FlowTestId IN';
const testVersionKey = (testId: string | null, versionId: string): string => `${testId}|${versionId}`;
const definitionVersionKey = (definitionId: string | null, versionNumber: number | null): string =>
  `${definitionId}|${versionNumber}`;
const elementKey = ({ elementName, path }: CoveredFlowElement): string => JSON.stringify([elementName, path]);

const lookupAsyncCoverage = Effect.fn('Apex.lookupAsyncFlowCoverage')(function* (
  connection: Connection,
  tests: readonly ApexTestResultDataRaw[],
  resultRows: readonly FlowTestResultRow[]
) {
  const rows = resultRows.filter(row => 'FlowTestId' in row);
  const versions = yield* queryByValues(
    connection,
    Flow,
    `${versionQuery} WHERE DefinitionId IN`
  )(rows.map(row => row.FlowDefinitionId).filter(isNotNull));
  const coverage = yield* queryByValues(connection, FlowTestCoverage, coverageQuery)(rows.map(row => row.FlowTestId));
  const versionIds = new Map(versions.map(row => [definitionVersionKey(row.DefinitionId, row.VersionNumber), row.Id]));
  const coverageByTestVersion = new Map(coverage.map(row => [testVersionKey(row.FlowTestId, row.FlowVersionId), row]));
  const resultsById = new Map<string | undefined, (typeof rows)[number]>(rows.map(row => [row.Id, row]));
  return tests.map((test): CoverageRow => {
    const result = resultsById.get(test.id);
    if (!result) return {};
    const versionId = versionIds.get(definitionVersionKey(result.FlowDefinitionId, result.FlowVersionNumber));
    return {
      row: versionId ? coverageByTestVersion.get(testVersionKey(result.FlowTestId, versionId)) : undefined,
      versionNumber: result.FlowVersionNumber ?? undefined,
      startTime: result.TestStartDateTime ? Date.parse(result.TestStartDateTime) : undefined
    };
  });
});

const lookupSyncCoverage = Effect.fn('Apex.lookupSyncFlowCoverage')(function* (
  connection: Connection,
  tests: readonly ApexTestResultDataRaw[],
  requestStartTime?: number
) {
  // Salesforce LastModifiedDate has one-second precision.
  const startTime = isUndefined(requestStartTime) ? undefined : Math.floor(requestStartTime / 1000) * 1000;
  const flowTests = yield* queryByValues(
    connection,
    FlowTest,
    'SELECT Id, DeveloperName, NamespacePrefix FROM FlowTest WHERE DeveloperName IN'
  )(tests.map(test => test.methodName).filter(isNotUndefined));
  const coverage = yield* queryByValues(connection, FlowTestCoverage, coverageQuery)(flowTests.map(test => test.Id));
  const versions = yield* queryByValues(
    connection,
    Flow,
    `${versionQuery} WHERE Id IN`
  )(coverage.map(row => row.FlowVersionId));
  const versionsById = new Map(versions.map(row => [row.Id, row]));
  const testsById = new Map(flowTests.map(test => [test.Id, test]));
  const newestFirst = coverage.toSorted((a, b) => Date.parse(b.LastModifiedDate) - Date.parse(a.LastModifiedDate));
  return tests.map((test): CoverageRow => {
    // A sync result's namespace is flowtesting or flowtesting.<namespace>.
    const namespace = test.apexClass.namespacePrefix?.split('.').slice(1).join('.') ?? '';
    const row = newestFirst.find(candidate => {
      if (candidate.FlowTestId === null) return false;
      const flowTest = testsById.get(candidate.FlowTestId);
      const definition = versionsById.get(candidate.FlowVersionId)?.Definition;
      return (
        flowTest?.DeveloperName === test.methodName &&
        (flowTest?.NamespacePrefix ?? '') === namespace &&
        definition?.DeveloperName === test.apexClass.name &&
        (definition.NamespacePrefix ?? '') === namespace
      );
    });
    return { row, startTime, versionNumber: row ? versionsById.get(row.FlowVersionId)?.VersionNumber : undefined };
  });
});

const coverageForTest = ({ row, startTime, versionNumber }: CoverageRow, passed: boolean): PerTestFlowCoverage => {
  if (!row) return { status: 'unavailable', unavailableReason: 'No flow coverage was recorded for this test' };
  if (row.IsStale) return { status: 'unavailable', unavailableReason: 'Flow coverage is marked stale' };
  if (isNotUndefined(startTime) && Date.parse(row.LastModifiedDate) < startTime) {
    return { status: 'unavailable', unavailableReason: 'Flow coverage was not updated by this run' };
  }
  const covered = row.NumElementsCovered ?? 0;
  const total = covered + (row.NumElementsNotCovered ?? 0);
  return {
    status: 'available',
    flowVersionId: row.FlowVersionId,
    ...(isNotUndefined(versionNumber) ? { flowVersionNumber: versionNumber } : {}),
    numElementsCovered: passed ? covered : 0,
    numElementsNotCovered: passed ? total - covered : total,
    percentage: calculatePercentage(passed ? covered : 0, total),
    isStale: false,
    coveredElements: []
  };
};

const queryCoveredElements = Effect.fn('Apex.queryCoveredFlowElements')(function* (
  connection: Connection,
  flowTestIds: readonly string[]
) {
  const elements = yield* queryByValues(
    connection,
    FlowElementTestCoverage,
    'SELECT FlowTestId, FlowVersionId, ElementName, ElementType, Path, Position FROM FlowElementTestCoverage WHERE FlowTestId IN'
  )(flowTestIds);
  return Arr.groupBy(elements, row => testVersionKey(row.FlowTestId, row.FlowVersionId));
});

const runCoverage = (coverage: readonly PerTestFlowCoverage[]): string | undefined => {
  const versions = Object.values(
    Arr.groupBy(
      coverage.filter(item => item.status === 'available'),
      item => item.flowVersionId
    )
  );
  if (versions.length === 0) return undefined;
  const totals = versions.map(tests => {
    const elements = new Set(tests.flatMap(test => test.coveredElements.map(elementKey)));
    return {
      // Core's largest per-test count is a floor when element rows are missing.
      covered: Math.max(elements.size, ...tests.map(test => test.numElementsCovered)),
      total: Math.max(...tests.map(test => test.numElementsCovered + test.numElementsNotCovered))
    };
  });
  return calculatePercentage(
    totals.reduce((sum, version) => sum + version.covered, 0),
    totals.reduce((sum, version) => sum + version.total, 0)
  );
};

/** Adds Flow coverage without affecting the Apex coverage fields. */
export const addFlowCoverage = Effect.fn('Apex.addFlowCoverage')(function* (
  connection: Connection,
  result: TestResultRaw,
  run: FlowTestRun
) {
  const flowTests = result.tests.filter(test => test.category === 'Flow');
  if (flowTests.length === 0 || selectFlowTestCoverage(Number(connection.getApiVersion()) || 0) !== FlowTestCoverage)
    return result;

  const rows = yield* 'rows' in run
    ? lookupAsyncCoverage(connection, flowTests, run.rows)
    : lookupSyncCoverage(connection, flowTests, run.startTime);
  const testsWithCoverage = flowTests.map((test, index) => {
    const passed = test.outcome === 'Pass' || test.outcome === 'Skip';
    const found = coverageForTest(rows[index], passed);
    return {
      test,
      found,
      flowTestId: passed && found.status === 'available' ? rows[index].row?.FlowTestId : undefined
    };
  });
  const elements = yield* queryCoveredElements(
    connection,
    testsWithCoverage.flatMap(test => (test.flowTestId ? [test.flowTestId] : []))
  );
  const coverage = new Map(
    testsWithCoverage.map(({ test, found, flowTestId }) => {
      if (found.status !== 'available' || !flowTestId) return [test, found] as const;
      const visits = elements[testVersionKey(flowTestId, found.flowVersionId)] ?? [];
      const coveredElements = Arr.dedupeWith(
        visits
          .toSorted((a, b) => (a.Position ?? Infinity) - (b.Position ?? Infinity))
          .flatMap(row =>
            row.ElementName === null
              ? []
              : [
                  {
                    elementName: row.ElementName,
                    ...(isNotNull(row.ElementType) ? { elementType: row.ElementType } : {}),
                    path: row.Path
                  }
                ]
          ),
        (a, b) => a.elementName === b.elementName && a.path === b.path
      );
      return [test, { ...found, coveredElements }] as const;
    })
  );
  const flowTestRunCoverage = runCoverage([...coverage.values()]);
  return {
    ...result,
    summary: { ...result.summary, ...(isNotUndefined(flowTestRunCoverage) ? { flowTestRunCoverage } : {}) },
    tests: result.tests.map(test => (test.category === 'Flow' ? { ...test, flowCoverage: coverage.get(test) } : test))
  };
});
