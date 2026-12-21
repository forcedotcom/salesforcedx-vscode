/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TestResult } from '@salesforce/vscode-services/v2';
import * as Schema from 'effect/Schema';

export type CoverageMode = 'collapsed' | 'expanded';
export type ResultSort = { column: 'name' | 'outcome' | 'coverage' | 'runtime'; ascending: boolean };

type TestOutcome = TestResult['tests'][number]['outcome'];
const ThresholdSetting = Schema.Literals(['coverage', 'runtime']);
export type ThresholdSetting = typeof ThresholdSetting.Type;

export type CoverageEntry = {
  readonly name: string;
  readonly percentage?: number;
  readonly low: boolean;
  readonly action: number;
};

export type CoverageGaps = {
  readonly count: number;
  readonly label: string;
  readonly ranges: readonly { readonly label: string; readonly action: number }[];
};

export type ComponentCoverageRow = {
  readonly name: string;
  readonly namespace?: string;
  readonly type: 'ApexClass' | 'ApexTrigger';
  readonly percentage: number;
  readonly lines: number;
  readonly uncoveredLines: number;
  readonly low: boolean;
  readonly action: number;
  readonly gapAction?: number;
  readonly tests?: readonly {
    readonly name: string;
    readonly outcome: TestOutcome;
    readonly action: number;
    readonly failure?: number;
    readonly message?: string | null;
  }[];
};

export type ResultRow = {
  readonly name: string;
  readonly outcome: TestOutcome | 'Pending';
  readonly runtime: string;
  readonly runtimeMs: number;
  readonly isSlow: boolean;
  readonly message?: string | null;
  readonly action: number;
  readonly failure?: number;
  readonly coverage: readonly CoverageEntry[];
  readonly lowCoverageCount: number;
  readonly coverageSummary: string;
  readonly failed: boolean;
};

export type RunSummary = {
  readonly key: string;
  readonly timestamp?: number;
  readonly testClass?: string;
  readonly outcome?: string;
};

export type ResultsLabels = {
  readonly filterHelp: string;
  readonly filterPlaceholder: string;
  readonly filter: string;
  readonly filterComponents: string;
  readonly failedOnly: string;
  readonly failedTestsOnly: string;
  readonly belowThresholdOnly: string;
  readonly noMatches: string;
  readonly noMatchingComponents: string;
  readonly expandAll: string;
  readonly collapseAll: string;
  readonly collapse: string;
  readonly empty: string;
  readonly test: string;
  readonly tests: string;
  readonly components: string;
  readonly apexClass: string;
  readonly apexTrigger: string;
  readonly type: string;
  readonly outcome: string;
  readonly coverage: string;
  readonly runtime: string;
  readonly runtimeHelp: string;
  readonly runtimeThreshold: string;
  readonly editCoverageThreshold: string;
  readonly editRuntimeThreshold: string;
  readonly unavailable: string;
  readonly low: string;
  readonly meetsThreshold: string;
  readonly coverageHelp: string;
  readonly warningCoverage: string;
  readonly goodCoverage: string;
  readonly coverageExplanation: string;
  readonly componentCoverageExplanation: string;
  readonly coverageTreemap: string;
  readonly coverageTreemapHelp: string;
  readonly localNamespace: string;
  readonly openCoverageTreemap: string;
  readonly lines: string;
  readonly uncoveredLines: string;
  readonly copyUncovered: string;
  readonly opening: string;
  readonly recentRuns: string;
  readonly latestRun: string;
  readonly viewReport: string;
  readonly copyReport: string;
  readonly reportCopied: string;
  readonly reportCopyFailed: string;
  readonly outcomes: Record<TestOutcome, string>;
  readonly pending: string;
  readonly viewCurrentRun: string;
};

export type ResultsSnapshot = {
  readonly type: 'results';
  readonly renderId: number;
  readonly orgId?: string;
  readonly rows?: readonly ResultRow[];
  readonly coverageGaps?: Readonly<Record<number, CoverageGaps>>;
  readonly components?: readonly ComponentCoverageRow[];
  readonly hasComponents?: boolean;
  readonly runs: readonly RunSummary[];
  readonly selectedRun?: string;
  readonly activeRun?: { readonly key: string; readonly label: string };
  readonly live?: {
    readonly label: string;
    readonly monitoring: boolean;
    readonly showProgress: boolean;
    readonly error?: string;
    readonly completed?: number;
    readonly total?: number;
    readonly counts?: string;
    readonly progressLabel?: string;
  };
  readonly hasReport: boolean;
  readonly opening: boolean;
  readonly strings: ResultsLabels;
};

export const ResultsActionSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('ready') }),
  Schema.Struct({ type: Schema.Literal('requestComponents') }),
  Schema.Struct({ type: Schema.Literal('openTreemap'), actions: Schema.Array(Schema.Int) }),
  Schema.Struct({ type: Schema.Literal('filterTreemap'), actions: Schema.Array(Schema.Int) }),
  Schema.Struct({ type: Schema.Literal('selectRun'), orgId: Schema.String, runKey: Schema.String }),
  Schema.Struct({ type: Schema.Literal('viewReport'), renderId: Schema.Int }),
  Schema.Struct({ type: Schema.Literal('copyReport'), renderId: Schema.Int }),
  Schema.Struct({ type: Schema.Literal('openThresholdSetting'), setting: ThresholdSetting }),
  Schema.Struct({ type: Schema.Literal('showCoverageGaps'), renderId: Schema.Int, action: Schema.Int }),
  Schema.Struct({ type: Schema.Literal('open'), renderId: Schema.Int, action: Schema.Int }),
  Schema.Struct({ type: Schema.Literal('copyUncovered'), renderId: Schema.Int, action: Schema.Int })
]);
export type ResultsAction = typeof ResultsActionSchema.Type;

export type ReportCopyResult = {
  readonly type: 'reportCopyResult';
  readonly renderId: number;
  readonly copied: boolean;
};

export type ResultsEvent = ResultsSnapshot | ReportCopyResult | { readonly type: 'sourceSettled' };
