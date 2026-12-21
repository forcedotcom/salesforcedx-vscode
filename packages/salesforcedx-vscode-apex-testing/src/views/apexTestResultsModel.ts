/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { formatDuration } from '@salesforce/apex-node/reporters/formatDuration';
import type { TestResult } from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as Filter from 'effect/Filter';
import * as Order from 'effect/Order';

const isFailure = (outcome: TestResult['tests'][number]['outcome']) => outcome === 'Fail' || outcome === 'CompileFail';

type ApexSourceType = 'ApexClass' | 'ApexTrigger';
type SourcePosition = { readonly line: number; readonly column: number };
type CoverageSource = {
  readonly kind: 'coverage';
  readonly type: ApexSourceType;
  readonly id: string;
  readonly position?: SourcePosition;
};
type ApexSourceReference = {
  readonly type: ApexSourceType;
  readonly fullName: string;
};

const componentName = (name: string, namespace?: string) => (namespace ? `${namespace}.${name}` : name);

export type ResultSource =
  | { readonly kind: 'test'; readonly reference: ApexSourceReference }
  | CoverageSource
  | {
      readonly kind: 'failure';
      readonly references: readonly ApexSourceReference[];
      readonly position: SourcePosition;
      readonly message?: string;
    };

export type ComponentCoverageRow = {
  readonly name: string;
  readonly namespace?: string;
  readonly type: ApexSourceType;
  readonly percentage: number;
  readonly lines: number;
  readonly low: boolean;
  readonly uncovered: { readonly count: number; readonly ranges: LineRange[] };
  readonly source: CoverageSource;
  readonly tests: readonly { readonly name: string; readonly outcome: TestResult['tests'][number]['outcome'] }[];
};

export type ComponentCoverageSummary = Omit<ComponentCoverageRow, 'tests'> & { readonly tests: undefined };

const stackFramePattern = /^(Class|Trigger)\.([\w.]+): line (\d+), column (\d+)\s*$/m;

const toMetadataName = (name: string, namespace?: string | null) => (namespace ? `${namespace}__${name}` : name);

const testSource = (fullName: string): ResultSource => ({ kind: 'test', reference: { type: 'ApexClass', fullName } });

export const pendingTestSource = (method: string) => {
  const [first, second, third] = method.split('.');
  return testSource(third ? toMetadataName(second, first) : first);
};

const failureSource = (testClassName: string, stackTrace: string, message?: string): ResultSource | undefined => {
  const frame = stackTrace.match(stackFramePattern);
  if (!frame) return undefined;

  const [, kind, symbol, line, column] = frame;
  const type = kind === 'Class' ? 'ApexClass' : 'ApexTrigger';
  // A class frame ends with a method. A trigger frame may end with a method or just the trigger name.
  const parts = symbol.split('.');
  const [first, second] = type === 'ApexClass' ? parts.slice(0, -1) : parts;
  if (!first || Number(line) === 0) return undefined;

  // Dot notation can mean a namespace or an inner class. Let the catalog verify the candidate.
  const names = second ? [toMetadataName(second, first), first] : [first];
  const preferred = names.includes(testClassName) ? [testClassName] : names;
  return {
    kind: 'failure',
    references: preferred.map(fullName => ({ type, fullName })),
    position: { line: Number(line) - 1, column: Math.max(0, Number(column) - 1) },
    message
  };
};

type LineRange = { start: number; end: number };

const summarizeUncoveredLines = (lines: readonly number[]) => {
  const sorted = Arr.dedupeAdjacent(Arr.sort(lines, Order.Number));
  const ranges = sorted.reduce<LineRange[]>((grouped, line) => {
    const previous = grouped.at(-1);
    if (previous && line === previous.end + 1) {
      previous.end = line;
    } else {
      grouped.push({ start: line, end: line });
    }
    return grouped;
  }, []);
  return { count: sorted.length, ranges };
};

export const coverageKey = (id: string) => id.slice(0, 15);

type AggregateCoverage = NonNullable<TestResult['codecoverage']>[number];

const classPercentage = ({ percentage, numLinesCovered, numLinesUncovered }: AggregateCoverage) => {
  const reported = Number.parseFloat(percentage);
  if (!Number.isFinite(reported)) return undefined;
  // The saved report rounds to whole percentages, so a large class with gaps can report 100%.
  return reported === 100 && numLinesUncovered > 0
    ? Math.min(99.99, (100 * numLinesCovered) / (numLinesCovered + numLinesUncovered))
    : reported;
};

const executableLines = ({ numLinesCovered, numLinesUncovered, uncoveredLines }: AggregateCoverage) => {
  const total = numLinesCovered + numLinesUncovered;
  return Number.isFinite(total) && total > 0 ? total : Math.max(1, uncoveredLines.length);
};

export const buildResultRows = (result: TestResult, coverageThreshold: number, performanceThresholdMs: number) => {
  const coverageById = new Map(
    result.codecoverage?.map(entry => {
      const percentage = classPercentage(entry);
      return [
        coverageKey(entry.apexId),
        {
          percentage,
          name: componentName(entry.name, entry.namespace),
          namespace: entry.namespace,
          low: percentage !== undefined && percentage < coverageThreshold,
          uncovered: summarizeUncoveredLines(entry.uncoveredLines),
          type: entry.type
        }
      ] as const;
    })
  );

  const rows = result.tests
    .filter(test => test.category !== 'Flow')
    .map(test => {
      const { name, namespacePrefix } = test.apexClass;
      const fullName = toMetadataName(name, namespacePrefix);
      return {
        name: test.fullName,
        outcome: test.outcome,
        failed: isFailure(test.outcome),
        runtime: formatDuration(test.runTime),
        runtimeMs: test.runTime,
        isSlow: test.runTime > performanceThresholdMs,
        message: test.message,
        source: testSource(fullName),
        failure:
          isFailure(test.outcome) && test.stackTrace
            ? failureSource(fullName, test.stackTrace, test.message ?? undefined)
            : undefined,
        coverage: (test.perClassCoverage ?? []).map(coverage => {
          const id = coverage.apexClassOrTriggerId;
          const aggregate = coverageById.get(coverageKey(id));
          const coverageSource: CoverageSource = {
            kind: 'coverage',
            id,
            type: aggregate?.type ?? (id.startsWith('01p') ? 'ApexClass' : 'ApexTrigger')
          };
          return {
            name: aggregate
              ? componentName(coverage.apexClassOrTriggerName, aggregate.namespace)
              : coverage.apexClassOrTriggerName,
            percentage: aggregate?.percentage,
            low: aggregate?.low ?? false,
            uncovered: aggregate?.uncovered,
            source: coverageSource
          };
        })
      };
    });
  const [failures, otherResults] = Arr.partition(
    rows,
    Filter.fromPredicate(row => row.failed)
  );
  return [...failures, ...otherResults];
};

/** Convert the aggregate coverage saved with a result into component summaries without examining individual tests. */
export const buildComponentCoverageSummaries = (
  result: TestResult,
  coverageThreshold: number
): ComponentCoverageSummary[] =>
  (result.codecoverage ?? []).flatMap(coverage => {
    const percentage = classPercentage(coverage);
    if (percentage === undefined) return [];
    const id = coverage.apexId;
    return [
      {
        name: componentName(coverage.name, coverage.namespace),
        namespace: coverage.namespace,
        type: coverage.type,
        percentage,
        lines: executableLines(coverage),
        low: percentage < coverageThreshold,
        uncovered: summarizeUncoveredLines(coverage.uncoveredLines),
        source: { kind: 'coverage', type: coverage.type, id },
        tests: undefined
      } satisfies ComponentCoverageSummary
    ];
  });

/** Pivot the aggregate coverage saved with a result into components and the result's exercising tests. */
export const buildComponentCoverageRows = (result: TestResult, coverageThreshold: number): ComponentCoverageRow[] => {
  const testsByComponent = new Map<string, ComponentCoverageRow['tests'][number][]>();
  result.tests
    .filter(test => test.category !== 'Flow')
    .forEach(test => {
      test.perClassCoverage?.forEach(coverage => {
        const key = coverageKey(coverage.apexClassOrTriggerId);
        const tests = testsByComponent.get(key);
        if (tests) tests.push({ name: test.fullName, outcome: test.outcome });
        else testsByComponent.set(key, [{ name: test.fullName, outcome: test.outcome }]);
      });
    });

  return buildComponentCoverageSummaries(result, coverageThreshold).map(
    component =>
      ({
        ...component,
        tests: testsByComponent.get(coverageKey(component.source.id)) ?? []
      }) satisfies ComponentCoverageRow
  );
};
