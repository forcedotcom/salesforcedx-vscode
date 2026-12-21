/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { TestResultSchema } from '@salesforce/apex-node/effect';
import * as Schema from 'effect/Schema';
import {
  buildComponentCoverageRows,
  buildComponentCoverageSummaries,
  buildResultRows,
  pendingTestSource
} from '../../../src/views/apexTestResultsModel';

it.each([
  ['SmokeCheck.exercise', 'SmokeCheck'],
  ['demo.SmokeCheck.exercise', 'demo__SmokeCheck']
])('resolves the pending method %s to its test class', (method, fullName) => {
  expect(pendingTestSource(method)).toEqual({ kind: 'test', reference: { type: 'ApexClass', fullName } });
});

const classId = '01p000000000001';
const routerId = '01p000000000002';
const triggerId = '01q000000000001';
const coverage = (name: string, id: string, percentage: string) => ({
  apexClassOrTriggerName: name,
  apexClassOrTriggerId: id,
  apexTestClassId: classId,
  apexTestMethodName: 'exercise',
  numLinesCovered: 0,
  numLinesUncovered: 1,
  percentage
});

const result = Schema.decodeSync(TestResultSchema)({
  summary: {
    failRate: '50%',
    testsRan: 2,
    orgId: '00D3t000001vIruEAE',
    outcome: 'Failed',
    passing: 1,
    failing: 1,
    skipped: 0,
    passRate: '50%',
    skipRate: '0%',
    testStartTime: '2026-12-10T11:00:00Z',
    testExecutionTimeInMs: 0,
    testTotalTimeInMs: 0,
    commandTimeInMs: 0,
    hostname: 'localhost'
  },
  codecoverage: [
    {
      apexId: `${routerId}AAA`,
      name: 'BrokerRouter',
      type: 'ApexClass',
      numLinesCovered: 17,
      numLinesUncovered: 3,
      percentage: '85%',
      coveredLines: [],
      uncoveredLines: [12, 9, 10, 9],
      namespace: 'demo'
    },
    {
      apexId: triggerId,
      name: 'ListingTrigger',
      type: 'ApexTrigger',
      numLinesCovered: 0,
      numLinesUncovered: 1,
      percentage: '0%',
      coveredLines: [],
      uncoveredLines: [5]
    }
  ],
  tests: [
    {
      apexClass: { id: classId, name: 'SmokeCheck', namespacePrefix: 'demo', fullName: 'demo.SmokeCheck' },
      methodName: 'check',
      fullName: 'demo.SmokeCheck.check',
      runTime: 0,
      outcome: 'Pass'
    },
    {
      apexClass: { id: classId, name: 'SmokeCheck', namespacePrefix: 'demo', fullName: 'demo.SmokeCheck' },
      methodName: 'exercise',
      fullName: 'demo.SmokeCheck.exercise',
      runTime: 15,
      outcome: 'Fail',
      message: 'Expected a broker',
      stackTrace: 'Class.demo.BrokerRouter.assign: line 16, column 3\nClass.demo.SmokeCheck.exercise: line 8, column 1',
      perClassCoverage: [coverage('BrokerRouter', routerId, '75%'), coverage('ListingTrigger', triggerId, '0%')]
    }
  ]
});

describe('Apex test results rows', () => {
  it('joins class-wide coverage and uncovered ranges by component ID and prioritizes failures', () => {
    const [failure, pass] = buildResultRows(result, 75, 15);
    expect(failure.coverage).toEqual([
      {
        name: 'demo.BrokerRouter',
        percentage: 85,
        low: false,
        uncovered: {
          count: 3,
          ranges: [
            { start: 9, end: 10 },
            { start: 12, end: 12 }
          ]
        },
        source: { kind: 'coverage', type: 'ApexClass', id: routerId }
      },
      {
        name: 'ListingTrigger',
        percentage: 0,
        low: true,
        uncovered: { count: 1, ranges: [{ start: 5, end: 5 }] },
        source: { kind: 'coverage', type: 'ApexTrigger', id: triggerId }
      }
    ]);
    expect(pass.coverage).toEqual([]);
    expect(pass.outcome).toBe('Pass');
    expect([failure.runtime, pass.runtime]).toEqual(['15ms', '0ms']);
    expect([failure.isSlow, pass.isSlow]).toEqual([false, false]);
    expect(buildResultRows(result, 75, 14).map(row => row.isSlow)).toEqual([true, false]);
  });

  it('keeps source links when class-wide coverage is missing from an older run', () => {
    const [failure] = buildResultRows({ ...result, codecoverage: undefined }, 75, 15);
    expect(failure.coverage).toHaveLength(2);
    expect(failure.coverage[0]).toMatchObject({
      source: { id: routerId },
      percentage: undefined,
      uncovered: undefined,
      low: false
    });
  });

  it('does not round a class with uncovered lines up to 100 percent', () => {
    const [router, trigger] = result.codecoverage ?? [];
    const [failure] = buildResultRows(
      {
        ...result,
        codecoverage: [
          { ...router, percentage: '100%', numLinesCovered: 30_000 },
          { ...trigger, percentage: '100%', numLinesCovered: 1, numLinesUncovered: 0, uncoveredLines: [] }
        ]
      },
      75,
      15
    );
    expect(failure.coverage[0]).toMatchObject({ percentage: 99.99, uncovered: { count: 3 } });
    expect(failure.coverage[1]).toMatchObject({ percentage: 100, uncovered: { count: 0, ranges: [] } });
  });

  it('pivots the saved aggregate coverage snapshot into components with the tests that exercised each one', () => {
    const [router, trigger] = buildComponentCoverageRows(result, 75);

    expect(router).toMatchObject({
      name: 'demo.BrokerRouter',
      namespace: 'demo',
      type: 'ApexClass',
      percentage: 85,
      lines: 20,
      low: false,
      uncovered: {
        count: 3,
        ranges: [
          { start: 9, end: 10 },
          { start: 12, end: 12 }
        ]
      },
      source: { kind: 'coverage', type: 'ApexClass', id: `${routerId}AAA` },
      tests: [{ name: 'demo.SmokeCheck.exercise', outcome: 'Fail' }]
    });
    expect(trigger).toMatchObject({
      name: 'ListingTrigger',
      type: 'ApexTrigger',
      percentage: 0,
      lines: 1,
      low: true,
      uncovered: { count: 1, ranges: [{ start: 5, end: 5 }] },
      source: { kind: 'coverage', type: 'ApexTrigger', id: triggerId },
      tests: [{ name: 'demo.SmokeCheck.exercise', outcome: 'Fail' }]
    });
  });

  it('builds component summaries without associated test details', () => {
    const [router, trigger] = buildComponentCoverageSummaries(result, 75);

    expect(router).toMatchObject({
      name: 'demo.BrokerRouter',
      namespace: 'demo',
      type: 'ApexClass',
      percentage: 85,
      tests: undefined
    });
    expect(trigger).toMatchObject({ name: 'ListingTrigger', type: 'ApexTrigger', percentage: 0, tests: undefined });
  });

  it('opens the test class separately from the top failure frame', () => {
    const [failure] = buildResultRows(result, 75, 5000);
    expect(failure.source).toEqual({
      kind: 'test',
      reference: { type: 'ApexClass', fullName: 'demo__SmokeCheck' }
    });
    expect(failure.failure).toEqual({
      kind: 'failure',
      references: [
        { type: 'ApexClass', fullName: 'demo__BrokerRouter' },
        { type: 'ApexClass', fullName: 'demo' }
      ],
      position: { line: 15, column: 2 },
      message: 'Expected a broker'
    });
  });
});
