/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { TestResultSchema } from '@salesforce/apex-node/effect';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  ApexTestService,
  type DefaultOrgInfo,
  FsService,
  OrgId,
  type SalesforceVSCodeServicesApiV2,
  SettingsService,
  TargetOrgRef,
  WorkspaceService
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { FileType } from 'vscode';
import { URI, Utils } from 'vscode-uri';
import {
  type ApexTestRun,
  readRecentTestRuns,
  refreshSelection,
  testRunKey
} from '../../../src/views/apexTestRunHistory';

const directory = URI.parse('memfs:/workspace/.sfdx/tools/testresults/apex/00D3t000001vIruEAE');
const orgId = Schema.decodeUnknownSync(OrgId)('00D3t000001vIruEAE');
const runId = (index: number) => `70700000000${String(index).padStart(4, '0')}`;
const makeRun = (index: number, org: string = orgId) =>
  Schema.decodeUnknownSync(TestResultSchema)({
    summary: {
      failRate: '0%',
      testsRan: 1,
      orgId: org,
      outcome: 'Passed',
      passing: 1,
      failing: 0,
      skipped: 0,
      passRate: '100%',
      skipRate: '0%',
      testStartTime: `2026-12-01T11:${String(index).padStart(2, '0')}:00Z`,
      testExecutionTimeInMs: 1,
      testTotalTimeInMs: 1,
      commandTimeInMs: 1,
      hostname: 'localhost',
      testRunId: runId(index)
    },
    tests: []
  });

const json = (index: number) => Utils.joinPath(directory, `test-result-${runId(index)}.json`);
const reportUri = (id?: string) => Utils.joinPath(directory, `test-result-${id ?? 'default'}.md`);
const saved = Array.from({ length: 12 }, (_, index) => makeRun(index + 1));
const otherOrg = makeRun(13, '00D3t000001vIrzEAE');
const files = [
  { uri: reportUri(runId(11)), type: FileType.File },
  { uri: Utils.joinPath(directory, `test-result-${runId(11)}.txt`), type: FileType.File },
  { uri: Utils.joinPath(directory, `test-result-${runId(12)}.txt`), type: FileType.File },
  ...[...saved, otherOrg].map(({ summary }, index) => ({ uri: json(index + 1), type: FileType.File, summary })),
  { uri: json(14), type: FileType.File },
  { uri: Utils.joinPath(directory, `test-result-${runId(14)}-codecoverage.json`), type: FileType.File },
  { uri: json(15), type: FileType.Directory }
];
const readDirectoryWithTypes = vi.fn(() => Effect.succeed(files));
const readTestResult = vi.fn((uri: URI) => {
  const result = [...saved, otherOrg].find((_, index) => json(index + 1).path === uri.path);
  return result ? Effect.succeed(result) : Effect.fail(new Error('Invalid result'));
});

const layer = Layer.mergeAll(
  Layer.succeed(ExtensionProviderService, {
    getServicesApi: Effect.succeed({
      v2: { services: { ApexTestService, FsService, SettingsService, TargetOrgRef, WorkspaceService } }
    } as SalesforceVSCodeServicesApiV2)
  } as ExtensionProviderService['Service']),
  Layer.succeed(ApexTestService, { readTestResult } as unknown as ApexTestService['Service']),
  Layer.succeed(SettingsService, {
    getValueOrElse: (_section: string, _key: string, fallback: unknown) => Effect.succeed(fallback)
  } as unknown as SettingsService['Service']),
  Layer.effect(TargetOrgRef, SubscriptionRef.make<DefaultOrgInfo>({ orgId })),
  Layer.succeed(WorkspaceService, {
    getWorkspaceInfoOrThrow: () => Effect.succeed({ uri: URI.parse('memfs:/workspace') })
  } as unknown as WorkspaceService['Service']),
  Layer.succeed(FsService, {
    createDirectory: () => Effect.void,
    readDirectoryWithTypes,
    stat: (uri: URI) => Effect.succeed({ mtime: files.findIndex(entry => entry.uri.path === uri.path) })
  } as unknown as FsService['Service'])
);
const recentRuns = (latest?: ApexTestRun) =>
  readRecentTestRuns(orgId.slice(0, 15), latest).pipe(Effect.provide(layer), Effect.runPromise);

describe('Recent Apex test runs', () => {
  it('keeps a selection only while the latest and selected runs remain in history', () => {
    const selected = { result: makeRun(1) };
    const latest = { result: makeRun(2) };
    const previous = [latest, selected];
    const refreshed = { ...selected };
    expect(refreshSelection(previous, [latest, refreshed], selected)).toBe(refreshed);
    expect(refreshSelection(previous, [], selected)).toBeUndefined();
    expect(refreshSelection(previous, [latest], selected)).toBeUndefined();
    expect(refreshSelection(previous, [{ result: makeRun(3) }, ...previous], selected)).toBeUndefined();
  });

  it('offers the 10 most recent usable runs for the active org with their matching reports', async () => {
    const runs = await recentRuns();
    expect(runs.map(testRunKey)).toEqual(
      saved
        .slice(-10)
        .toReversed()
        .map(run => run.summary.testRunId)
    );
    expect(runs[1].report?.uri.path).toBe(reportUri(runId(11)).path);
    expect(runs[0].report?.format).toBe('text');
    expect(runs[2].report).toBeUndefined();
    expect(readTestResult.mock.calls.map(([uri]) => uri.path)).not.toContain(files.at(-2)?.uri.path);
  });

  it('includes a just-completed run and deduplicates it when its result file exists', async () => {
    const latest = { result: makeRun(15) };
    const runs = await recentRuns(latest);
    expect(runs).toHaveLength(10);
    expect(runs[0].result).toBe(latest.result);
    const savedLatest = await recentRuns({ result: saved[11] });
    expect(savedLatest.filter(run => testRunKey(run) === runId(12))).toHaveLength(1);
  });
});
