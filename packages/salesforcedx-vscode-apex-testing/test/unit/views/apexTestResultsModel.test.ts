/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { TestResultSchema } from '@salesforce/apex-node/effect';
import * as Schema from 'effect/Schema';
import { buildResultRows } from '../../../src/views/apexTestResultsModel';

const classId = '01p000000000001';
const coverage = (name: string, id: string, percentage: string) => ({
  apexClassOrTriggerName: name,
  apexClassOrTriggerId: id,
  apexTestClassId: classId,
  apexTestMethodName: 'exercise',
  numLinesCovered: 0,
  numLinesUncovered: 1,
  percentage
});

const result = Schema.decodeUnknownSync(TestResultSchema)({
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
      perClassCoverage: [
        coverage('BrokerRouter', '01p000000000002', '75%'),
        coverage('ListingTrigger', '01q000000000001', '0%')
      ]
    }
  ]
});

describe('Apex test results rows', () => {
  it('shows all covered components, preserves zero coverage and prioritizes failures', () => {
    const [failure, pass] = buildResultRows(result, 75, 15);
    expect(failure.coverage).toEqual([
      {
        name: 'BrokerRouter',
        percentage: 75,
        low: false,
        source: { kind: 'coverage', type: 'ApexClass', id: '01p000000000002' }
      },
      {
        name: 'ListingTrigger',
        percentage: 0,
        low: true,
        source: { kind: 'coverage', type: 'ApexTrigger', id: '01q000000000001' }
      }
    ]);
    expect(pass.coverage).toEqual([]);
    expect(pass.outcome).toBe('Pass');
    expect([failure.runtime, pass.runtime]).toEqual(['15ms', '0ms']);
    expect([failure.isSlow, pass.isSlow]).toEqual([false, false]);
    expect(buildResultRows(result, 75, 14).map(row => row.isSlow)).toEqual([true, false]);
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
