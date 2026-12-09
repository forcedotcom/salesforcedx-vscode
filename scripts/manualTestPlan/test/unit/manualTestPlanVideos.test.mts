/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeServices from '@effect/platform-node/NodeServices';
import { type GitHub, GitHubLayer, type WorkflowRun } from '@salesforce/octokit-effect';
import { ConfigProvider, Effect, Layer, Logger, Option, Schema } from 'effect';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { parse } from 'yaml';
import { validateWorkflow } from '../../../shared/validateWorkflow.mts';
import { renderManualTestPlan } from '../../manualTestPlan.mts';
import {
  downloadArtifact,
  readPullResolution,
  resolveVideoPulls,
  updateManualTestPlanVideos
} from '../../manualTestPlanVideos.mts';
import {
  appendVideoSection,
  readVideoManifest,
  removeVideoSection,
  renderVideoManifest,
  videoSection,
  videosEnd,
  videosStart
} from '../../videoManifest.mts';
import { jobArtifact, latestTargetRun, targetLanes, Workflow } from '../../videoTargets.mts';

const repository = 'forcedotcom/salesforcedx-vscode';
const config = () => ConfigProvider.fromEnvRecord({ GITHUB_REPOSITORY: repository, IDEE_GH_TOKEN: 'test-token' });
const target = {
  spec: 'packages/salesforcedx-vscode-apex-log/test/playwright/specs/executeAnonymous.headless.spec.ts',
  workflow: 'Apex Log E2E (Playwright)',
  job: 'e2e-web'
};
const testingTarget = {
  spec: 'packages/salesforcedx-vscode-apex-testing/test/playwright/specs/runApexTestsCommandPalette.headless.spec.ts',
  workflow: 'Apex Testing E2E (Playwright)',
  job: 'e2e-web'
};
const testingLanes = ['org-wide', 'class-scoped', 'ride-along'];
const checklist = 'Human summary\n\n- [x] Keep manual checklist\n';
const plan = renderManualTestPlan(
  {
    _tag: 'Checklist',
    items: [
      { ...target, _tag: 'WatchVideo' },
      { ...testingTarget, _tag: 'WatchVideo' }
    ]
  },
  'head'
);
const initialBody = `${checklist}${plan}\n`;
const run = (id: number, name = target.workflow, path = 'apexLogE2E.yml', sha = 'head'): WorkflowRun => ({
  id,
  name,
  path: `.github/workflows/${path}`,
  head_sha: sha,
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1
});
const job = (id: number, name: string) => ({
  id,
  name,
  conclusion: 'success',
  started_at: '2026-11-01T00:00:00Z',
  completed_at: '2026-11-01T01:00:00Z'
});
const artifact = (id: number, name: string, sha = 'head') => ({
  id,
  name,
  expired: false,
  created_at: '2026-11-01T00:59:00Z',
  workflow_run: { head_sha: sha }
});

const fixture = () => ({
  headRepository: repository,
  body: initialBody,
  state: 'OPEN',
  sha: 'head',
  nextSha: 'head',
  readCount: 0,
  external: 'success',
  status: 'success',
  statusContext: 'external-status',
  runs: [run(10), run(20, testingTarget.workflow, 'apexTestingE2E.yml')],
  artifacts: [
    artifact(1, 'playwright-report-apex-log-web'),
    artifact(2, 'playwright-test-results-apex-log-web'),
    ...testingLanes.flatMap((lane, i) => [
      artifact(i * 2 + 3, `playwright-report-apex-testing-web-${lane}`),
      artifact(i * 2 + 4, `playwright-test-results-apex-testing-web-${lane}`)
    ])
  ],
  jobs: [job(1, 'apexLog·web'), ...testingLanes.map((lane, i) => job(i + 2, `apexTesting·web·${lane}`))],
  jobsByRun: new Map<number, ReturnType<typeof job>[]>(),
  workflowSources: new Map<string, string>(),
  commitShas: ['head'],
  collectedShas: new Array<string>(),
  changedFiles: new Array<string>(),
  writes: new Array<string>(),
  downloads: new Array<number>(),
  publishes: new Array<string>(),
  logs: new Array<unknown>(),
  urls: new Array<string>()
});

const withGitHub = async <A, E>(
  state: ReturnType<typeof fixture>,
  program: Effect.Effect<A, E, GitHub | NodeServices.NodeServices>
) => {
  const fetchMock = mock.method(globalThis, 'fetch', (request: string | URL | Request, options?: RequestInit) => {
    const url = new URL(typeof request === 'string' ? request : request instanceof URL ? request.href : request.url);
    state.urls.push(url.href);
    const path = url.pathname;
    const data = (() => {
      if (path === '/graphql') {
        state.readCount += 1;
        return {
          data: {
            repository: {
              pullRequest: {
                reviewDecision: null,
                isDraft: false,
                state: state.state,
                body: state.body,
                baseRefName: 'develop',
                headRefOid: state.readCount > 1 ? state.nextSha : state.sha,
                author: { login: 'test-user' },
                headRepository: { nameWithOwner: state.headRepository },
                baseRepository: { nameWithOwner: repository }
              }
            }
          }
        };
      }
      if (path.endsWith('/pulls/8497') && options?.method === 'PATCH') {
        const changed = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ body: Schema.String })))(
          options.body
        );
        state.body = changed.body;
        state.writes.push(changed.body);
        return {};
      }
      if (path.endsWith('/pulls/8497/commits')) return state.commitShas.map(sha => ({ sha }));
      if (path.endsWith('/pulls/8497/files')) return state.changedFiles.map(filename => ({ filename }));
      if (path.endsWith('/commits/head/pulls') || path.endsWith('/commits/old/pulls')) return [{ number: 8497 }];
      if (path.endsWith('/status')) return { statuses: [{ id: 1, context: state.statusContext, state: state.status }] };
      if (path.endsWith('/check-runs'))
        return {
          total_count: 1,
          check_runs: [
            {
              id: 1,
              name: 'external',
              app: { id: 2, slug: 'external' },
              status: state.external === 'pending' ? 'queued' : 'completed',
              conclusion: state.external
            }
          ]
        };
      if (path.endsWith('/actions/runs')) {
        const sha = url.searchParams.get('head_sha');
        const workflowRuns = state.runs
          .filter(workflowRun => workflowRun.head_sha === sha)
          .map(workflowRun => ({ ...workflowRun, event: 'push', head_repository: { full_name: repository } }));
        return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
      }
      if (path.startsWith(`/repos/${repository}/contents/`)) {
        const workflowPath = path.replace(`/repos/${repository}/contents/`, '');
        const ref = url.searchParams.get('ref');
        assert.ok(state.runs.some(candidate => candidate.path === workflowPath && candidate.head_sha === ref));
        const source = state.workflowSources.get(`${ref}:${workflowPath}`) ?? readFileSync(workflowPath, 'utf8');
        return {
          type: 'file',
          encoding: 'base64',
          content: Buffer.from(source).toString('base64').replaceAll(/.{60}/g, '$&\n')
        };
      }
      if (path.endsWith('/artifacts')) return { total_count: state.artifacts.length, artifacts: state.artifacts };
      if (path.endsWith('/jobs')) {
        const jobs = state.jobsByRun.get(Number(path.split('/').at(-2))) ?? state.jobs;
        return { total_count: jobs.length, jobs };
      }
      assert.fail(`Unexpected request: ${url.href}`);
    })();
    const response = new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
    Object.defineProperty(response, 'url', { value: url.href });
    return Promise.resolve(response);
  });
  try {
    const configLayer = ConfigProvider.layer(config());
    return await program.pipe(
      Effect.provide(configLayer),
      Effect.provide(Layer.mergeAll(GitHubLayer.pipe(Layer.provide(configLayer)), NodeServices.layer)),
      Effect.runPromise
    );
  } finally {
    fetchMock.mock.restore();
  }
};

const withSingleTarget = (state: ReturnType<typeof fixture>, selected = target) => {
  state.body = `${checklist}${renderManualTestPlan(
    { _tag: 'Checklist', items: [{ ...selected, _tag: 'WatchVideo' }] },
    'head'
  )}\n`;
};

test('streams artifact bytes to disk through the local Octokit client', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'manual-test-plan-artifact-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, '7.zip');
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const fetchMock = mock.method(globalThis, 'fetch', (request: string | URL | Request) => {
    const url = new URL(typeof request === 'string' ? request : request instanceof URL ? request.href : request.url);
    assert.match(url.pathname, /\/repos\/forcedotcom\/salesforcedx-vscode\/actions\/artifacts\/7\/zip$/);
    const response = new Response(bytes, { headers: { 'content-type': 'application/zip' } });
    Object.defineProperty(response, 'url', { value: url.href });
    return Promise.resolve(response);
  });
  try {
    const configLayer = ConfigProvider.layer(config());
    await downloadArtifact(repository, 7, path).pipe(
      Effect.provide(configLayer),
      Effect.provide(Layer.mergeAll(GitHubLayer.pipe(Layer.provide(configLayer)), NodeServices.layer)),
      Effect.runPromise
    );
    assert.deepEqual(readFileSync(path), bytes);
  } finally {
    fetchMock.mock.restore();
  }
});

const update = (
  state: ReturnType<typeof fixture>,
  clear = false,
  duringCollect?: () => void,
  hasVideo: (sha: string) => boolean = () => true
) =>
  withGitHub(
    state,
    updateManualTestPlanVideos(
      { pr: 8497, sha: 'head', clear },
      {
        collect: input =>
          Effect.sync(() => {
            duringCollect?.();
            state.collectedShas.push(input.sha);
            state.downloads.push(...input.pairs.map(pair => pair.results));
            return hasVideo(input.sha)
              ? [
                  {
                    path: `${input.dir}/${input.pairs[0].results}.webm`,
                    title: 'test',
                    project: 'chromium',
                    retry: 1
                  }
                ]
              : [];
          }),
        publish: input =>
          Effect.sync(() => {
            state.publishes.push(input.body);
            // Model the documented gh transformation of standalone video image references to bare URLs.
            state.body = input.body.replaceAll(
              /!\[\]\([^)]+\.webm\)/g,
              'https://github.com/user-attachments/assets/video'
            );
          })
      }
    ).pipe(
      Effect.scoped,
      Effect.provide(NodeServices.layer),
      Effect.provide(Logger.layer([Logger.make(({ message }) => state.logs.push(message))]))
    )
  );

test('completion gate rereads all workflows, external checks and commit statuses', async () => {
  for (const outcome of ['queued', 'in_progress', 'failure', 'cancelled']) {
    const state = fixture();
    state.runs[1] = {
      ...state.runs[1],
      status: outcome === 'queued' || outcome === 'in_progress' ? outcome : 'completed',
      conclusion: outcome
    };
    await update(state);
    assert.equal(state.publishes.length, 0);
    assert.equal(state.downloads.length, 0);
    assert.equal(state.body, initialBody);
    assert.partialDeepStrictEqual(state.logs, [
      [
        'Checks blocking manual test plan video publication',
        { checks: [{ key: 'workflow:.github/workflows/apexTestingE2E.yml', conclusion: outcome }] }
      ]
    ]);
  }
  for (const key of ['external', 'status'] as const) {
    const state = fixture();
    state[key] = 'pending';
    await update(state);
    assert.equal(state.publishes.length, 0);
  }
});

test('inlines a matching Playwright recording while Category Approve is in progress', async () => {
  const state = fixture();
  withSingleTarget(state);
  state.runs.push({
    ...run(30, 'Category Approve', 'categoryApprove.yml'),
    status: 'in_progress',
    conclusion: null
  });

  await update(state);

  assert.deepEqual(state.downloads, [2]);
  assert.equal(state.publishes.length, 1);
  assert.match(videoSection(state.body) ?? '', /^https:\/\/github\.com\/user-attachments\/assets\/video$/m);
});

test('one all-green batch contains both #8497 targets and successful matrix lane labels', async () => {
  const state = fixture();
  await update(state);
  assert.equal(state.publishes.length, 1, JSON.stringify(state));
  assert.equal(state.downloads.length, 4);
  assert.ok(state.body.startsWith(initialBody));
  assert.match(state.body, /executeAnonymous\.headless\.spec\.ts/);
  assert.match(state.body, /runApexTestsCommandPalette\.headless\.spec\.ts/);
  for (const lane of testingLanes) assert.ok(state.body.includes(`apexTesting·web·${lane}`));
  assert.ok(state.body.endsWith(videosEnd));
});

test('Snyk commit statuses do not block video publication', async () => {
  for (const context of ['security/snyk (Salesforce OSS )', 'license/snyk (Salesforce OSS )']) {
    for (const outcome of ['failure', 'error', 'pending']) {
      const state = fixture();
      state.statusContext = context;
      state.status = outcome;
      await update(state);
      assert.equal(state.publishes.length, 1);
    }
  }
});

test('ignoring Snyk commit statuses does not ignore other failing checks', async () => {
  const state = fixture();
  state.statusContext = 'security/snyk (Salesforce OSS )';
  state.status = 'failure';
  state.external = 'failure';
  await update(state);
  assert.equal(state.publishes.length, 0);
});

test('falls back to an earlier PR run and matches its pre-rename job label', async () => {
  const state = fixture();
  withSingleTarget(state);
  state.commitShas = ['oldest', 'older', 'newer', 'head'];
  state.runs.push(
    run(5, target.workflow, 'apexLogE2E.yml', 'older'),
    run(6, target.workflow, 'apexLogE2E.yml', 'newer')
  );
  const workflowPath = '.github/workflows/apexLogE2E.yml';
  const checkedOutWorkflow = readFileSync(workflowPath, 'utf8');
  assert.match(checkedOutWorkflow, /name: apexLog·web/);
  state.workflowSources.set(`older:${workflowPath}`, checkedOutWorkflow.replace('    name: apexLog·web\n', ''));
  state.jobsByRun.set(5, [job(5, 'e2e-web')]);
  state.artifacts.push(
    artifact(30, 'playwright-report-apex-log-web', 'older'),
    artifact(31, 'playwright-test-results-apex-log-web', 'older'),
    artifact(32, 'playwright-report-apex-log-web', 'newer'),
    artifact(33, 'playwright-test-results-apex-log-web', 'newer')
  );

  await update(state, false, undefined, sha => sha === 'older');

  assert.deepEqual(state.collectedShas, ['head', 'newer', 'older']);
  assert.deepEqual(state.downloads, [2, 33, 31]);
  assert.equal(state.publishes.length, 1);
  assert.match(videoSection(state.body) ?? '', /\/ e2e-web \/ .*commit older/);
});

test('does not use an earlier video when the PR changes the target spec', async () => {
  const state = fixture();
  withSingleTarget(state);
  state.commitShas = ['older', 'head'];
  state.changedFiles = [target.spec];
  state.runs.push(run(5, target.workflow, 'apexLogE2E.yml', 'older'));
  state.artifacts.push(
    artifact(30, 'playwright-report-apex-log-web', 'older'),
    artifact(31, 'playwright-test-results-apex-log-web', 'older')
  );

  await update(state, false, undefined, sha => sha === 'older');

  assert.deepEqual(state.collectedShas, ['head']);
  assert.equal(state.publishes.length, 0);
});

test('does not use an earlier video when the PR changes the target workflow', async () => {
  const state = fixture();
  withSingleTarget(state);
  state.commitShas = ['older', 'head'];
  state.changedFiles = ['.github/workflows/apexLogE2E.yml'];
  state.runs.push(run(5, target.workflow, 'apexLogE2E.yml', 'older'));
  state.artifacts.push(
    artifact(30, 'playwright-report-apex-log-web', 'older'),
    artifact(31, 'playwright-test-results-apex-log-web', 'older')
  );

  await update(state, false, undefined, sha => sha === 'older');

  assert.deepEqual(state.collectedShas, ['head']);
  assert.equal(state.publishes.length, 0);
});

test('pending then out-of-order green completions publish once, reruns replace without duplicates', async () => {
  const state = fixture();
  state.status = 'pending';
  await update(state);
  state.status = 'success';
  await update(state);
  await update(state);
  assert.equal(state.publishes.length, 1);
  state.runs[1] = { ...state.runs[1], run_attempt: 2 };
  await update(state);
  assert.equal(state.publishes.length, 2);
  assert.equal(state.body.split(videosStart).length, 2);
  assert.equal(removeVideoSection(state.body), initialBody);
});

test('partial gh uploads are retried rather than accepting the published fingerprint', async () => {
  for (const path of ['/tmp/videos/test.webm', 'C:/Temp/videos/test.webm', 'C:\\Temp\\videos\\test.webm']) {
    const state = fixture();
    await update(state);
    // Unrewritten local reference left by an unsuccessful upload, independent of the test host OS.
    state.body = state.publishes[0].replaceAll(/!\[\]\([^)]+\.webm\)/g, `![](${path})`);
    await update(state);
    assert.equal(state.publishes.length, 2, path);
    assert.equal(state.body.split(videosStart).length, 2);
  }
});

test('updater excludes itself, but rereads CI and latest body after collecting videos', async () => {
  const self = fixture();
  self.runs.push({
    ...run(30, 'Manual Test Plan Videos', 'manual-test-plan-videos.yml'),
    status: 'in_progress',
    conclusion: 'pending'
  });
  await update(self);
  assert.equal(self.publishes.length, 1);

  const pending = fixture();
  await update(pending, false, () => {
    pending.status = 'pending';
    pending.external = 'failure';
  });
  assert.equal(pending.publishes.length, 0);
  assert.partialDeepStrictEqual(pending.logs, [
    [
      'Checks blocking manual test plan video publication',
      {
        checks: [
          { key: 'status:external-status', state: 'pending' },
          { key: 'check:2:external', conclusion: 'failure' }
        ]
      }
    ]
  ]);

  const edited = fixture();
  await update(edited, false, () => {
    edited.body = `${initialBody}\nHuman footer added while downloading\n`;
  });
  assert.equal(removeVideoSection(edited.body), `${initialBody}\nHuman footer added while downloading\n`);

  const changedPlan = fixture();
  await update(changedPlan, false, () => {
    changedPlan.body = initialBody.replace('"sha":"head"', '"sha":"different"');
  });
  assert.equal(changedPlan.publishes.length, 0);
});

test('job reruns pass every correctly paired artifact attempt to metadata resolution', async () => {
  const state = fixture();
  state.jobs[0] = { ...state.jobs[0], conclusion: 'failure' };
  state.jobs.push({
    ...job(10, 'apexLog·web'),
    started_at: '2026-11-01T02:00:00Z',
    completed_at: '2026-11-01T03:00:00Z'
  });
  state.artifacts.push(
    { ...artifact(30, 'playwright-report-apex-log-web'), created_at: '2026-11-01T02:59:00Z' },
    { ...artifact(31, 'playwright-test-results-apex-log-web'), created_at: '2026-11-01T02:59:00Z' }
  );
  await update(state);
  assert.deepEqual(state.downloads.slice(0, 2), [2, 31]);
  assert.equal(state.publishes.length, 1);
});

test('only matching successful matrix lanes are attached; a missing lane preserves checklist', async () => {
  const state = fixture();
  state.jobs[2] = { ...state.jobs[2], conclusion: 'skipped' };
  state.artifacts = state.artifacts.filter(value => !value.name.endsWith('ride-along'));
  await update(state);
  assert.equal(state.publishes.length, 1);
  assert.equal(removeVideoSection(state.body), initialBody);
  const section = videoSection(state.body) ?? '';
  assert.ok(section.includes('apexTesting·web·org-wide'));
  assert.equal(section.includes('apexTesting·web·class-scoped'), false);
  assert.equal(section.includes('apexTesting·web·ride-along'), false);
});

test('closed, stale heads and heads changing during downloads never write', async () => {
  for (const change of [{ state: 'CLOSED' }, { sha: 'old' }, { nextSha: 'new' }]) {
    const state = { ...fixture(), ...change };
    await update(state);
    assert.equal(state.publishes.length, 0);
    assert.equal(state.writes.length, 0);
  }
});

test('missing, invalid and stale video manifests skip downloads and publication', async () => {
  for (const body of [
    checklist,
    `${checklist}<!-- manual-test-plan-video-targets {invalid} -->`,
    initialBody.replace('"sha":"head"', '"sha":"old"')
  ]) {
    const state = { ...fixture(), body };
    await update(state);
    assert.equal(state.body, body);
    assert.deepEqual(state.downloads, []);
    assert.deepEqual(state.publishes, []);
    assert.deepEqual(state.writes, []);
  }
});

test('wrong-package, wrong-job and malformed targets never download or publish', async () => {
  for (const selected of [
    { ...target, spec: testingTarget.spec },
    { ...target, job: 'absent' },
    { ...target, job: 'e2e-web | e2e-desktop' },
    ...[
      '/absolute/test/playwright/feature.spec.ts',
      'test/playwright/feature.spec.ts',
      target.spec.replace('executeAnonymous', 'bad$'),
      target.spec.replace('executeAnonymous', '../executeAnonymous')
    ].map(spec => ({ ...target, spec }))
  ]) {
    const state = fixture();
    withSingleTarget(state, selected);
    const body = state.body;
    await update(state);
    assert.equal(state.body, body);
    assert.deepEqual(state.downloads, [], JSON.stringify(selected));
    assert.deepEqual(state.publishes, []);
    assert.deepEqual(state.writes, []);
  }
});

test('publication uses the checked-out workflow, not a matching run name alone', async () => {
  const state = fixture();
  withSingleTarget(state, { ...testingTarget, workflow: target.workflow });
  state.runs = [run(10, target.workflow, 'apexTestingE2E.yml')];
  const workflowPath = state.runs[0].path;
  state.workflowSources.set(
    `head:${workflowPath}`,
    readFileSync(workflowPath, 'utf8').replace(testingTarget.workflow, target.workflow)
  );
  await update(state);
  assert.deepEqual(state.downloads, []);
  assert.deepEqual(state.publishes, []);
});

test('a run revision cannot select artifacts outside the checked-out workflow', async () => {
  const state = fixture();
  withSingleTarget(state);
  const workflowPath = state.runs[0].path;
  state.workflowSources.set(
    `head:${workflowPath}`,
    readFileSync(workflowPath, 'utf8').replace('playwright-test-results-apex-log-web', 'run-defined-results')
  );
  state.artifacts = [artifact(1, 'playwright-report-apex-log-web'), artifact(30, 'run-defined-results')];

  await update(state);

  assert.deepEqual(state.downloads, []);
  assert.deepEqual(state.publishes, []);
});

test('either missing artifact in a report/results pair prevents publication', async () => {
  for (const name of ['playwright-report-apex-log-web', 'playwright-test-results-apex-log-web']) {
    const state = fixture();
    withSingleTarget(state);
    state.artifacts = state.artifacts.filter(value => value.name !== name);
    const body = state.body;
    await update(state);
    assert.equal(state.body, body);
    assert.deepEqual(state.downloads, []);
    assert.deepEqual(state.publishes, []);
  }
});

test('missing and expired artifacts preserve the plan, and absent videos do not write', async () => {
  for (const expired of [false, true]) {
    const state = fixture();
    state.artifacts = expired ? state.artifacts.map(value => ({ ...value, expired })) : [];
    await update(state);
    assert.equal(state.body, initialBody);
    assert.equal(state.publishes.length, 0);
  }
  const absent = fixture();
  await withGitHub(
    absent,
    updateManualTestPlanVideos(
      { pr: 8497, sha: 'head', clear: false },
      {
        collect: () => Effect.succeed([]),
        publish: () => Effect.die(new Error('Must not publish'))
      }
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  );
  assert.equal(absent.body, initialBody);
});

test('synchronize removes stale video block only, leaves current-SHA videos alone', async () => {
  const state = fixture();
  state.body = `${appendVideoSection(initialBody, `${videosStart}\n{"sha":"old"}\nold video\n${videosEnd}`)}\nHuman footer`;
  await update(state, true);
  assert.equal(state.body, `${initialBody}\nHuman footer`);
  state.body = appendVideoSection(initialBody, `${videosStart}\n{"sha":"head"}\ncurrent video\n${videosEnd}`);
  await update(state, true);
  assert.equal(state.writes.length, 1);
});

test('fork PRs skip resolution, cleanup and publication without artifact reads', async () => {
  const state = fixture();
  state.headRepository = 'someone/fork';
  for (const clear of [true, false]) {
    assert.deepEqual(await withGitHub(state, resolveVideoPulls({ kind: 'pull', pullNumber: 8497, clear })), []);
    await update(state, clear);
  }
  assert.deepEqual(await withGitHub(state, resolveVideoPulls({ kind: 'commit', sha: 'head' })), []);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.downloads, []);
  assert.deepEqual(state.publishes, []);
  assert.ok(
    state.urls.every(
      url => new URL(url).pathname === '/graphql' || new URL(url).pathname.endsWith('/commits/head/pulls')
    )
  );
});

test('completion associations resolve through commit, excluding stale and closed PRs', async () => {
  assert.deepEqual(await withGitHub(fixture(), resolveVideoPulls({ kind: 'commit', sha: 'head' })), [
    { pr: 8497, sha: 'head', clear: false }
  ]);
  assert.deepEqual(await withGitHub(fixture(), resolveVideoPulls({ kind: 'commit', sha: 'old' })), []);
  const closed = fixture();
  closed.state = 'CLOSED';
  assert.deepEqual(await withGitHub(closed, resolveVideoPulls({ kind: 'commit', sha: 'head' })), []);
  assert.deepEqual(await withGitHub(fixture(), resolveVideoPulls({ kind: 'pull', pullNumber: 8497, clear: false })), [
    { pr: 8497, sha: 'head', clear: false }
  ]);
});

test('event resolution delegates payload decoding and keeps event-specific behavior', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'manual-test-plan-event-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const eventPath = join(directory, 'event.json');
  const resolve = (name: string) =>
    readPullResolution(name, eventPath).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
  writeFileSync(eventPath, JSON.stringify({ inputs: { pull_number: '8497' } }));
  assert.deepEqual(await resolve('workflow_dispatch'), { kind: 'pull', pullNumber: 8497, clear: false });
  writeFileSync(eventPath, JSON.stringify({ action: 'synchronize', pull_request: { number: 8497 } }));
  assert.deepEqual(await resolve('pull_request_target'), { kind: 'pull', pullNumber: 8497, clear: true });
  writeFileSync(eventPath, JSON.stringify({ check_suite: { head_sha: 'head', pull_requests: [] } }));
  assert.deepEqual(await resolve('check_suite'), { kind: 'commit', sha: 'head' });
  writeFileSync(eventPath, JSON.stringify({ workflow_run: { head_sha: 'head', pull_requests: [] } }));
  assert.deepEqual(await resolve('workflow_run'), { kind: 'commit', sha: 'head' });
});

test('artifact and workflow selection use exact SHA and successful job upload timestamps', () => {
  assert.equal(latestTargetRun([run(1), { ...run(2), head_sha: 'old' }], 'head', target.workflow)?.id, 1);
  const eligible = artifact(1, 'results');
  const older = { ...eligible, id: 99, created_at: '2026-10-01T00:00:00Z' };
  assert.equal(jobArtifact([older, eligible], 'results', 'head', job(1, 'web'))?.id, 1);
  assert.equal(
    jobArtifact([{ ...eligible, workflow_run: { head_sha: 'old' } }], 'results', 'head', job(1, 'web')),
    undefined
  );
});

test('Apex Log resolves the web and desktop labels with unchanged artifact names', () => {
  const workflow = Schema.decodeUnknownSync(Workflow)(parse(readFileSync('.github/workflows/apexLogE2E.yml', 'utf8')));
  assert.deepEqual(targetLanes(workflow, target), [
    { name: 'apexLog·web', report: 'playwright-report-apex-log-web', results: 'playwright-test-results-apex-log-web' }
  ]);
  assert.deepEqual(
    targetLanes(workflow, { ...target, job: 'e2e-desktop' }),
    [
      ['macos-latest', 'mac'],
      ['windows-latest', 'win']
    ].map(([runner, osLabel]) => ({
      name: `apexLog·${osLabel}`,
      report: `playwright-report-apex-log-desktop-${runner}`,
      results: `playwright-test-results-apex-log-desktop-${runner}`
    }))
  );
});

test('Apex Testing resolves the OS alias for every desktop lane and preserves artifact names', () => {
  const workflow = Schema.decodeUnknownSync(Workflow)(
    parse(readFileSync('.github/workflows/apexTestingE2E.yml', 'utf8'))
  );
  assert.deepEqual(
    targetLanes(workflow, { ...testingTarget, job: 'e2e-desktop' }),
    [
      ['macos-latest', 'mac'],
      ['ubuntu-latest', 'linux'],
      ['windows-latest', 'win']
    ].flatMap(([runner, osLabel]) =>
      testingLanes.map(lane => ({
        name: `apexTesting·${osLabel}·${lane}`,
        report: `playwright-report-apex-testing-desktop-${runner}-${lane}`,
        results: `playwright-test-results-apex-testing-desktop-${runner}-${lane}`
      }))
    )
  );
  assert.equal(targetLanes(workflow, { ...testingTarget, spec: target.spec }).length, 0);
});

test('manifest lookup returns one Option shape for missing and invalid manifests', () => {
  for (const body of [
    checklist,
    '<!-- manual-test-plan-video-targets {"sha":"head","targets":[]}',
    '<!-- manual-test-plan-video-targets {invalid} -->',
    '<!-- manual-test-plan-video-targets {"sha":"head","targets":[{}]} -->'
  ]) {
    assert.deepEqual(readVideoManifest(body), Option.none());
  }
  const manifest = { sha: 'head', targets: [target] };
  assert.deepEqual(readVideoManifest(renderVideoManifest(manifest)), Option.some(manifest));
});

test('manifest escapes HTML comments; updater subscribes to video workflows and manual plan', () => {
  assert.ok(renderVideoManifest({ sha: 'head', targets: [{ ...target, workflow: '-->bad' }] }).includes('\\u003e'));
  const workflows = (path: string) =>
    Schema.decodeUnknownSync(
      Schema.Struct({ on: Schema.Struct({ workflow_run: Schema.Struct({ workflows: Schema.Array(Schema.String) }) }) })
    )(parse(readFileSync(path, 'utf8'))).on.workflow_run.workflows;
  const subscriptions = workflows('.github/workflows/manual-test-plan-videos.yml');
  for (const name of [target.workflow, testingTarget.workflow, 'Manual test plan']) {
    assert.ok(subscriptions.includes(name), name);
  }
  const workflow = readFileSync('.github/workflows/manual-test-plan-videos.yml', 'utf8');
  assert.match(workflow, /group: manual-test-plan-\$\{\{ matrix.pull.pr \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  assert.equal(workflow.match(/ref: \$\{\{ github\.event\.repository\.default_branch \}\}/g)?.length, 2);
  assert.doesNotMatch(workflow, /ref:.*(?:head|VIDEO_SHA)|git (?:checkout|show)|\/contents\//);
  assert.match(workflow, /queue: max/);
  assert.match(readFileSync('.github/workflows/manual-test-plan.yml', 'utf8'), /cancel-in-progress: true/);
  assert.match(workflow, /github.event.pull_request.head.repo.full_name == github.repository/);
  assert.equal(workflow.includes('CURSOR_API_KEY'), false);
  assert.ok(videoSection(initialBody) === undefined);
});

const queuedWorkflow = (queue: string, cancel = 'false', extra = '') => `
name: Queue validation
on: workflow_dispatch
concurrency:
  group: shared-pr
  cancel-in-progress: ${cancel}
  queue: ${queue}
jobs:
  test:
    runs-on: ubuntu-latest
    concurrency:
      group: shared-job
      cancel-in-progress: ${cancel}
      queue: ${queue}
    ${extra}
    steps:
      - run: echo tested
`;

test('workflow schema compatibility accepts only explicit non-cancelling max queues', () => {
  assert.deepEqual(validateWorkflow(queuedWorkflow('max')).errors, []);
  assert.ok(validateWorkflow(queuedWorkflow('max', 'true')).errors.length > 0);
  assert.ok(validateWorkflow(queuedWorkflow('invalid')).errors.length > 0);
  assert.ok(validateWorkflow(queuedWorkflow('max', 'false', 'unexpected: true')).errors.length > 0);
});
