/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import * as TestClock from 'effect/testing/TestClock';
import { parseStringPromise } from 'xml2js';
import { formatHuman } from '../../src/reporters/humanFormatting';
import { formatJUnit } from '../../src/reporters/junitFormatting';
import { formatTap } from '../../src/reporters/tapFormatting';
import {
  formatHumanReport,
  formatJUnitReport,
  formatMarkdownTextReport,
  formatMarkdownTextReportStream,
  formatTapReport
} from '../../src/effect';
import type { MarkdownTextReporterOptions } from '../../src/reporters/markdownTextReporter';
import {
  coverageFailResult,
  coverageResultWithCategory,
  getTestData,
  setupResult,
  successResult,
  testResults
} from '../reporters/testResults';

const timestamp = new Date('2026-01-02T03:04:05Z');

describe('Effect reporters', () => {
  test.each([successResult, testResults, coverageFailResult, setupResult])(
    'preserves human output and flags',
    async result => {
      for (const detailedCoverage of [false, true]) {
        for (const concise of [false, true]) {
          await expect(Effect.runPromise(formatHumanReport(result, { detailedCoverage, concise }))).resolves.toBe(
            formatHuman({ testResult: result, detailedCoverage, concise })
          );
          for (const lineEnding of ['\n', '\r\n'] as const) {
            const report = await Effect.runPromise(
              formatHumanReport(result, { detailedCoverage, concise, lineEnding })
            );
            expect(report).toBe(
              formatHuman({ testResult: result, detailedCoverage, concise }).replaceAll(/\r\n|\r|\n/g, lineEnding)
            );
            expect(report.replaceAll(lineEnding, '')).not.toMatch(/[\r\n]/);
          }
        }
      }
    }
  );

  test('preserves category columns and caller-selected line endings', async () => {
    await expect(
      Effect.runPromise(
        formatHumanReport(coverageResultWithCategory, {
          showCategory: true,
          detailedCoverage: true
        })
      )
    ).resolves.toBe(
      formatHuman({ testResult: coverageResultWithCategory, detailedCoverage: true, showCategory: true })
    );
    const windowsReport = await Effect.runPromise(formatHumanReport(successResult, { lineEnding: '\r\n' }));
    expect(windowsReport).toContain('\r\n\r\n');
  });

  test('defaults to non-detailed, non-concise human output with host-native line endings', async () => {
    await expect(Effect.runPromise(formatHumanReport(setupResult))).resolves.toBe(
      formatHuman({ testResult: setupResult, detailedCoverage: false })
    );
  });

  test('preserves TAP diagnostics, numbering, epilog, and final newline', async () => {
    const epilog = ['One', 'Two'];
    await expect(Effect.runPromise(formatTapReport(testResults, epilog))).resolves.toBe(formatTap(testResults, epilog));
    await expect(Effect.runPromise(formatTapReport({ ...testResults, tests: [] }))).resolves.toBe('1..0\n');
  });

  test.each(['\n', '\r\n'])('normalizes %j TAP stack traces for LF and CRLF output', async inputLineEnding => {
    const result = {
      ...testResults,
      tests: [
        {
          ...testResults.tests[0],
          outcome: 'Fail' as const,
          message: 'failure',
          stackTrace: `first${inputLineEnding}second`
        }
      ]
    };
    for (const lineEnding of [undefined, '\n', '\r\n'] as const) {
      await expect(Effect.runPromise(formatTapReport(result, ['One', 'Two'], lineEnding))).resolves.toBe(
        ['1..1', `not ok 1 ${result.tests[0].fullName}`, '# failure', '# first', '# second', '# One', '# Two', ''].join(
          lineEnding ?? '\n'
        )
      );
    }
  });

  test('preserves JUnit output against the supported formatter', async () => {
    const data = getTestData();
    await expect(Effect.runPromise(formatJUnitReport(data.testResults))).resolves.toBe(formatJUnit(data.testResults));
    await expect(Effect.runPromise(formatJUnitReport(data.setupResult))).resolves.toBe(formatJUnit(data.setupResult));
    await expect(Effect.runPromise(formatJUnitReport(data.successResult))).resolves.toBe(
      formatJUnit(data.successResult)
    );
  });

  test('produces parseable JUnit XML with special characters in properties and failures', async () => {
    const username = 'apex&ci@example.com';
    const message = 'CustomException: "Double quotes" in Class.Example.<init>';
    const stackTrace = 'Class.Example.<init>: line 158, column 1';
    const result = {
      ...testResults,
      summary: { ...testResults.summary, username },
      tests: [{ ...testResults.tests[0], outcome: 'Fail' as const, message, stackTrace }]
    };
    const expected = {
      testsuites: {
        testsuite: [
          {
            properties: [{ property: expect.arrayContaining([{ $: { name: 'username', value: username } }]) }],
            testcase: [{ failure: [{ $: { message }, _: stackTrace }] }]
          }
        ]
      }
    };

    await expect(parseStringPromise(formatJUnit(result))).resolves.toMatchObject(expected);
    await expect(parseStringPromise(await Effect.runPromise(formatJUnitReport(result)))).resolves.toMatchObject(
      expected
    );
  });

  test.each([
    { name: 'formatJUnit', format: formatJUnit },
    { name: 'formatJUnitReport', format: (result: typeof testResults) => Effect.runPromise(formatJUnitReport(result)) }
  ])('$name emits coverage properties only on the testcase with coverage', async ({ format }) => {
    const coverage = {
      apexClassOrTriggerName: 'pkg.Example&"',
      apexClassOrTriggerId: '01p000000000001AAA',
      apexTestClassId: '01p000000000002AAA',
      apexTestMethodName: 'testMethod',
      numLinesCovered: 3,
      numLinesUncovered: 0,
      percentage: '100%',
      coverage: { coveredLines: [1, 2, 3], uncoveredLines: [] }
    };
    const result = {
      ...testResults,
      tests: [
        {
          ...testResults.tests[0],
          methodName: coverage.apexTestMethodName,
          outcome: 'Fail' as const,
          message: 'Test failure',
          perClassCoverage: [coverage, { ...coverage, apexClassOrTriggerName: 'OtherClass' }]
        },
        { ...testResults.tests[1], perClassCoverage: undefined },
        { ...testResults.tests[2], perClassCoverage: [] }
      ]
    };

    await expect(parseStringPromise(await format(result))).resolves.toMatchObject({
      testsuites: {
        testsuite: [
          {
            testcase: [
              {
                properties: [
                  {
                    property: [
                      { $: { name: 'apexClassOrTriggerName', value: coverage.apexClassOrTriggerName } },
                      { $: { name: 'apexClassOrTriggerId', value: coverage.apexClassOrTriggerId } },
                      { $: { name: 'apexTestClassId', value: coverage.apexTestClassId } },
                      { $: { name: 'apexTestMethodName', value: 'testMethod' } },
                      { $: { name: 'numLinesCovered', value: '3' } },
                      { $: { name: 'numLinesUncovered', value: '0' } },
                      { $: { name: 'percentage', value: '100%' } },
                      { $: { name: 'coveredLines', value: '1,2,3' } },
                      { $: { name: 'uncoveredLines', value: '' } }
                    ]
                  }
                ],
                failure: [{ $: { message: 'Test failure' } }]
              },
              expect.not.objectContaining({ properties: expect.anything() }),
              expect.not.objectContaining({ properties: expect.anything() })
            ]
          }
        ]
      }
    });
  });

  test.each(['legacy', 'Effect'])('%s emits suite coverage only when requested and available', async reporter => {
    const { codecoverage: _coverage, ...withoutCoverage } = testResults;
    const name = 'pkg.Example&"';
    const result = {
      ...withoutCoverage,
      codecoverage: [
        {
          apexId: '01p000000000001AAA',
          name,
          type: 'ApexClass' as const,
          percentage: '75%',
          numLinesCovered: 3,
          numLinesUncovered: 1,
          coveredLines: [1, 2, 3],
          uncoveredLines: [4]
        }
      ]
    };
    const format = (input: typeof testResults, detailedCoverage: boolean) =>
      reporter === 'legacy'
        ? Promise.resolve(formatJUnit(input, detailedCoverage))
        : Effect.runPromise(formatJUnitReport(input, { detailedCoverage }));
    await expect(parseStringPromise(await format(result, true))).resolves.toMatchObject({
      testsuites: {
        testsuite: [
          {
            properties: [
              { property: expect.arrayContaining([{ $: { name: `coverage.${name}`, value: '75% (3/4 lines)' } }]) }
            ]
          }
        ]
      }
    });
    const summaryOnly = await format(withoutCoverage, false);
    expect(await format(result, false)).toBe(summaryOnly);
    expect(await format(withoutCoverage, true)).toBe(summaryOnly);
  });

  test.each(['markdown', 'text'] as const)('preserves %s output, thresholds, coverage, and sorting', async format => {
    for (const sortOrder of ['runtime', 'coverage', 'severity'] as const) {
      const options: MarkdownTextReporterOptions = {
        format,
        sortOrder,
        codeCoverage: true,
        performanceThresholdMs: 50,
        coverageThresholdPercent: 90,
        timestamp
      };
      const streamedReport = await Effect.runPromise(
        formatMarkdownTextReportStream(coverageFailResult, options).pipe(
          Effect.flatMap(Stream.runCollect),
          Effect.map(chunks => chunks.join(''))
        )
      );
      await expect(Effect.runPromise(formatMarkdownTextReport(coverageFailResult, options))).resolves.toBe(
        streamedReport
      );
    }
  });

  test('normalizes embedded error newlines to the requested line ending', async () => {
    const result = structuredClone(coverageFailResult);
    result.tests = result.tests.map(test =>
      test.outcome === 'Fail' ? { ...test, message: 'first\r\nsecond\rthird\n' } : test
    );
    const report = await Effect.runPromise(
      formatMarkdownTextReport(result, { format: 'text', timestamp, lineEnding: '\r\n' })
    );

    expect(report).toContain('first\r\nsecond\r\nthird\r\n');
    expect(report.replaceAll('\r\n', '')).not.toContain('\n');
    expect(report.replaceAll('\r\n', '')).not.toContain('\r');
  });

  it.effect('uses the Effect clock for the default Markdown timestamp and preserves defaults', ({ expect }) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(timestamp.getTime());
      const actual = yield* formatMarkdownTextReport(successResult);
      // Use the live clock for the comparison so ignoring the explicit timestamp fails the assertion.
      const explicit = yield* formatMarkdownTextReport(successResult, {
        timestamp,
        format: 'markdown',
        sortOrder: 'runtime',
        performanceThresholdMs: 5000,
        coverageThresholdPercent: 75,
        codeCoverage: false
      }).pipe(TestClock.withLive);
      expect(actual).toBe(explicit);
    })
  );

  test('reports formatter exceptions through the typed error channel, lazily', async () => {
    const result = structuredClone(successResult);
    Object.defineProperty(result.summary, 'outcome', {
      get: () => {
        throw new Error('bad summary');
      }
    });
    const report = formatHumanReport(result);
    await expect(Effect.runPromise(Effect.flip(report))).resolves.toMatchObject({
      _tag: 'ApexReportError',
      format: 'human',
      message: 'bad summary',
      cause: 'bad summary'
    });
  });
});
