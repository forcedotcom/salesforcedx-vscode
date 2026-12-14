/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { formatDuration } from '@salesforce/apex-node/reporters/formatDuration';
import type { TestResult } from '@salesforce/vscode-services/v2';

type ApexSourceType = 'ApexClass' | 'ApexTrigger';
type SourcePosition = { readonly line: number; readonly column: number };
type ApexSourceReference = {
  readonly type: ApexSourceType;
  readonly fullName: string;
};

export type ResultSource =
  | { readonly kind: 'test'; readonly reference: ApexSourceReference }
  | { readonly kind: 'coverage'; readonly type: ApexSourceType; readonly id: string }
  | {
      readonly kind: 'failure';
      readonly references: readonly ApexSourceReference[];
      readonly position: SourcePosition;
      readonly message?: string;
    };

const stackFramePattern = /^(Class|Trigger)\.([\w.]+): line (\d+), column (\d+)\s*$/m;

export const toMetadataName = (name: string, namespace?: string | null) => (namespace ? `${namespace}__${name}` : name);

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

export const buildResultRows = (result: TestResult, coverageThreshold: number, performanceThresholdMs: number) =>
  result.tests
    .filter(test => test.category !== 'Flow')
    .map(test => {
      const { name, namespacePrefix } = test.apexClass;
      const fullName = toMetadataName(name, namespacePrefix);
      const failed = test.outcome === 'Fail' || test.outcome === 'CompileFail';
      const source: ResultSource = { kind: 'test', reference: { type: 'ApexClass', fullName } };
      return {
        name: test.fullName,
        outcome: test.outcome,
        runtime: formatDuration(test.runTime),
        isSlow: test.runTime > performanceThresholdMs,
        message: test.message,
        source,
        failure:
          failed && test.stackTrace ? failureSource(fullName, test.stackTrace, test.message ?? undefined) : undefined,
        coverage: (test.perClassCoverage ?? []).map(coverage => {
          const percentage = Number.parseFloat(coverage.percentage);
          const id = coverage.apexClassOrTriggerId;
          const coverageSource: ResultSource = {
            kind: 'coverage',
            id,
            type: id.startsWith('01p') ? 'ApexClass' : 'ApexTrigger'
          };
          return {
            name: coverage.apexClassOrTriggerName,
            percentage: Number.isFinite(percentage) ? percentage : undefined,
            low: Number.isFinite(percentage) && percentage < coverageThreshold,
            source: coverageSource
          };
        })
      };
    })
    .toSorted(
      (left, right) =>
        Number(right.outcome === 'Fail' || right.outcome === 'CompileFail') -
        Number(left.outcome === 'Fail' || left.outcome === 'CompileFail')
    );
