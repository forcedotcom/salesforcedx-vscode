const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { parse } = require('yaml');
const preflight = require('../scripts/category-approve-preflight.cjs');
const { BOT_LOGIN, REQUIRED_CHECKS, preClassifyDecision } = require('../scripts/shared/categoryGates.cjs');
const greenChecks = REQUIRED_CHECKS.map(name => ({
  name,
  head_sha: 'abc123',
  status: 'completed',
  conclusion: 'success'
}));

const pull = {
  reviewDecision: 'REVIEW_REQUIRED',
  isDraft: false,
  state: 'OPEN',
  baseRefName: 'develop',
  headRefOid: 'abc123',
  author: { login: 'mshanemc' },
  headRepository: { nameWithOwner: 'forcedotcom/salesforcedx-vscode' },
  baseRepository: { nameWithOwner: 'forcedotcom/salesforcedx-vscode' }
};
const context = {
  repo: { owner: 'forcedotcom', repo: 'salesforcedx-vscode' },
  runId: 9,
  payload: { action: 'submitted', pull_request: { number: 8314 } }
};
const facts = {
  pull,
  teamMembershipState: 'active',
  files: [{ filename: 'README.md' }],
  statuses: [],
  checkRuns: greenChecks,
  reviews: [],
  botLogin: BOT_LOGIN
};

const fixture = (overrides = {}) => {
  const calls = [];
  const github = {
    graphql: async () => ({ repository: { pullRequest: overrides.pull ?? pull } }),
    paginate: async route => {
      calls.push(route);
      if (route.endsWith('/files')) return overrides.files ?? [{ filename: 'README.md' }];
      if (route.endsWith('/reviews')) return overrides.reviews ?? [];
      if (route.endsWith('/check-runs')) return overrides.runs ?? greenChecks;
      if (route.endsWith('/pulls')) return overrides.pulls ?? [];
      throw new Error(`unexpected route ${route}`);
    },
    request: async route => {
      calls.push(route);
      if (route.includes('/memberships/')) {
        if (overrides.membership === 'not found') throw Object.assign(new Error('not found'), { status: 404 });
        return { data: { state: overrides.membership ?? 'active' } };
      }
      if (route.endsWith('/status')) return { data: { statuses: overrides.statuses ?? [] } };
      throw new Error(`unexpected route ${route}`);
    }
  };
  return { github, calls };
};

test('denylisted file skips before reviews and checks are fetched', async () => {
  const { github, calls } = fixture({ files: [{ filename: '.github/workflows/apexLspE2E.yml' }] });
  assert.equal(await preflight({ github, context }), false);
  assert.equal(
    calls.some(route => route.endsWith('/reviews') || route.endsWith('/check-runs')),
    false
  );
});

test('shared pre-classify policy decides from facts without GitHub calls', () => {
  const approved = { user: { login: 'svc-idee-bot' }, state: 'APPROVED', commit_id: 'abc123' };
  const cases = [
    [{ pull: undefined }, 'Skip'],
    [{ pull: { ...pull, baseRefName: 'main' } }, 'Skip'],
    [{ pull: { ...pull, state: 'CLOSED' } }, 'Skip'],
    [{ pull: { ...pull, isDraft: true } }, 'Skip'],
    [{ pull: { ...pull, reviewDecision: 'CHANGES_REQUESTED' } }, 'Skip'],
    [{ pull: { ...pull, author: { login: 'dependabot[bot]' } } }, 'Skip'],
    [{ pull: { ...pull, headRepository: { nameWithOwner: 'someone/else' } } }, 'Skip'],
    [{ teamMembershipState: 'none' }, 'Skip'],
    [{ pull: { ...pull, headRefOid: '' } }, 'Skip'],
    [{ files: [{ filename: 'packages/foo/CODEOWNERS' }] }, 'Skip'],
    [{ checkRuns: [{ conclusion: 'failure' }] }, 'Skip'],
    [{ reviews: [approved] }, 'Skip'],
    [{ reviews: [approved], checkRuns: [{ conclusion: 'failure' }] }, 'Dismiss'],
    [{ reviews: [{ ...approved, commit_id: 'old-head' }] }, 'Classify'],
    [{ checkRuns: [{ conclusion: null, status: 'in_progress' }] }, 'Skip'],
    [{ checkRuns: [] }, 'Skip'],
    [{ statuses: [{ context: 'external', state: 'pending' }] }, 'Skip'],
    [{}, 'Classify']
  ];
  for (const [changes, expected] of cases) {
    assert.equal(preClassifyDecision({ ...facts, ...changes })._tag, expected, JSON.stringify(changes));
  }
});

test('preflight fetches a pull and returns the shared gate decision', async () => {
  const { github } = fixture({ reviews: [{ user: { login: BOT_LOGIN }, state: 'APPROVED', commit_id: 'abc123' }] });
  assert.equal(await preflight({ github, context }), false);
});

test('Snyk commit statuses do not block classification or dismiss an existing approval', async () => {
  const reviews = [{ user: { login: BOT_LOGIN }, state: 'APPROVED', commit_id: 'abc123' }];
  for (const statusContext of ['security/snyk (Salesforce OSS )', 'license/snyk (Salesforce OSS )', 'security/snyk']) {
    for (const state of ['failure', 'error', 'pending', 'success']) {
      const statuses = [{ context: statusContext, state }];
      assert.equal(preClassifyDecision({ ...facts, statuses })._tag, 'Classify');
      assert.deepEqual(preClassifyDecision({ ...facts, statuses, reviews }), {
        _tag: 'Skip',
        reason: 'bot already approved this head'
      });
      const { github } = fixture({ statuses });
      assert.equal(await preflight({ github, context }), true);
    }
  }
});

test('ignoring Snyk statuses preserves required checks and other failure/pending gates', () => {
  const snyk = { context: 'security/snyk (Salesforce OSS )', state: 'failure' };
  assert.equal(preClassifyDecision({ ...facts, statuses: [snyk], checkRuns: [] })._tag, 'Skip');
  for (const state of ['failure', 'pending']) {
    for (const context of ['salesforce-cla', 'security/snyk-other', 'other/security/snyk']) {
      assert.equal(preClassifyDecision({ ...facts, statuses: [snyk, { context, state }] })._tag, 'Skip');
    }
  }
  assert.equal(
    preClassifyDecision({
      ...facts,
      checkRuns: [...greenChecks, { name: 'security/snyk (Salesforce OSS )', conclusion: 'failure' }]
    })._tag,
    'Skip'
  );
});

test('a failed check after approval must run the approver to dismiss', async () => {
  const { github } = fixture({
    reviews: [{ user: { login: BOT_LOGIN }, state: 'APPROVED', commit_id: 'abc123' }],
    runs: [{ conclusion: 'failure' }]
  });
  assert.equal(await preflight({ github, context }), true);
});

test('preflight does not start the approver until required CI is present and green', async () => {
  for (const runs of [
    [],
    greenChecks.slice(1),
    [...greenChecks, { name: 'other CI', status: 'in_progress', conclusion: null }],
    greenChecks.map(run => ({ ...run, head_sha: 'old-head' }))
  ]) {
    const { github } = fixture({ runs });
    assert.equal(await preflight({ github, context }), false);
  }
  const { github } = fixture();
  assert.equal(await preflight({ github, context }), true);
});

test('check run with no attached pulls looks up open develop pulls', async () => {
  const { github, calls } = fixture({
    pulls: [
      { number: 8314, base: { ref: 'develop' }, state: 'open' },
      { number: 8315, base: { ref: 'main' }, state: 'open' }
    ]
  });
  assert.equal(
    await preflight({ github, context: { ...context, payload: { check_run: { head_sha: 'abc123' } } } }),
    true
  );
  assert.equal(
    calls.some(route => route.endsWith('/pulls')),
    true
  );
});

test('own check run does not start the approver', async () => {
  const { github, calls } = fixture();
  assert.equal(
    await preflight({ github, context: { ...context, payload: { check_run: { name: 'category-approve' } } } }),
    false
  );
  assert.deepEqual(calls, []);
});

test('bot approval reviews do not start the job', () => {
  const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
  assert.match(workflow.jobs['category-approve'].if, /github\.event\.review\.user\.login != 'svc-idee-bot'/);
});

test('all event types use event-based concurrency without a resolver job', () => {
  const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
  const job = workflow.jobs['category-approve'];
  assert.equal(workflow.concurrency, undefined);
  assert.equal(workflow.jobs['resolve-pulls'], undefined);
  assert.equal(job.needs, undefined);
  assert.equal(job.strategy, undefined);
  assert.deepEqual(job.concurrency, {
    group:
      'category-approve-${{ github.event.pull_request.number || github.event.check_run.pull_requests[0].number || github.run_id }}',
    'cancel-in-progress': true
  });
});

test('preflight receives the original check-run payload without matrix scoping', async () => {
  const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
  const job = workflow.jobs['category-approve'];
  const step = job.steps.find(step => step.id === 'preflight');
  assert.equal(step.env, undefined);
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction('require', 'process', 'github', 'context', step.with.script);
  const checkRunPayload = { check_run: { head_sha: 'abc123', pull_requests: [{ number: 8314 }, { number: 8315 }] } };
  const scopedContext = { ...context, payload: checkRunPayload };
  const { github } = fixture();
  const visited = [];
  github.graphql = async (_, { number }) => {
    visited.push(number);
    return { repository: { pullRequest: pull } };
  };
  let savedPayload;
  const requireTrusted = moduleName => {
    if (moduleName === 'node:fs') {
      return {
        existsSync: () => true,
        writeFileSync: (path, contents) => {
          assert.equal(path, '/runner/category-approve-event.json');
          savedPayload = JSON.parse(contents);
        }
      };
    }
    assert.equal(moduleName, '/runner/trusted-approver/scripts/category-approve-preflight.cjs');
    return preflight;
  };
  assert.equal(await run(requireTrusted, { env: { RUNNER_TEMP: '/runner' } }, github, scopedContext), true);
  assert.deepEqual(visited, [8314, 8315]);
  assert.deepEqual(savedPayload, checkRunPayload);
});

test(
  'dependency retries install only in the trusted approver worktree and propagate failures',
  { skip: process.platform === 'win32' && 'Tests the Ubuntu-only workflow Bash command' },
  t => {
    const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
    const install = workflow.jobs['category-approve'].steps.find(
      step => step.name === 'Install trusted approver dependencies'
    );
    assert.equal(install.if, "steps.preflight.outputs.result == 'true'");
    assert.equal(install.with['working-directory'], '${{ runner.temp }}/trusted-approver');
    const action = parse(readFileSync(join(__dirname, '..', install.uses, 'action.yml'), 'utf8'));
    const retry = action.runs.steps[0];
    assert.equal(retry.uses, 'salesforcecli/github-workflows/.github/actions/retry@main');
    assert.equal(retry.env.PNPM_INSTALL_WORKING_DIRECTORY, '${{ inputs.working-directory }}');

    const directory = mkdtempSync(join(tmpdir(), 'trusted-approver-install-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const trusted = join(directory, 'trusted approver');
    const bin = join(directory, 'bin');
    mkdirSync(trusted);
    mkdirSync(bin);
    writeFileSync(join(bin, 'pnpm'), '#!/bin/bash\npwd -P\nprintf "%s\\n" "$@"\nexit "$INSTALL_EXIT_CODE"\n', {
      mode: 0o755
    });
    for (const status of [0, 42]) {
      const result = spawnSync('bash', ['-e', '-c', retry.with.command], {
        cwd: __dirname,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          PNPM_INSTALL_WORKING_DIRECTORY: trusted,
          INSTALL_EXIT_CODE: String(status)
        },
        encoding: 'utf8'
      });
      assert.equal(result.status, status, result.stderr);
      assert.equal(result.stdout, `${realpathSync(trusted)}\ninstall\n--frozen-lockfile\n`);
    }
  }
);

test('workflow fails closed when develop does not contain the preflight helper', async () => {
  const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
  const script = workflow.jobs['category-approve'].steps.find(step => step.id === 'preflight').with.script;
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction('require', 'process', 'github', 'context', script);
  const absent = moduleName => {
    if (moduleName === 'node:fs') {
      return {
        writeFileSync: (path, contents) => {
          assert.equal(path, '/runner/category-approve-event.json');
          assert.deepEqual(JSON.parse(contents), context.payload);
        }
      };
    }
    throw new Error(`unexpected require ${moduleName}`);
  };
  await assert.rejects(run(absent, { env: { RUNNER_TEMP: '/runner' } }, {}, context), /unexpected require/);
});

test('workflow runs only trusted categoryApprove.mts from the PR working directory', t => {
  const directory = mkdtempSync(join(tmpdir(), 'category-approve-workflow-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const scripts = join(directory, 'trusted-approver', 'scripts');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(
    join(scripts, 'categoryApprove.ts'),
    'console.log("trusted categoryApprove.ts"); console.log(process.env.GITHUB_EVENT_PATH);\n'
  );
  writeFileSync(
    join(scripts, 'category-approve.mts'),
    'console.log("trusted category-approve.mts"); console.log(process.env.GITHUB_EVENT_PATH);\n'
  );
  writeFileSync(
    join(scripts, 'categoryApprove.mts'),
    'console.log("trusted categoryApprove.mts"); console.log(process.env.GITHUB_EVENT_PATH);\n'
  );
  const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
  const script = workflow.jobs['category-approve'].steps.find(step => step.name === 'Decide and approve').run;
  writeFileSync(
    join(scripts, 'runWithJevServer.mts'),
    "import { pathToFileURL } from 'node:url';\nawait import(pathToFileURL(process.argv[2]).href);\n"
  );
  const output = execFileSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
    cwd: join(__dirname, '..'),
    env: { ...process.env, RUNNER_TEMP: directory, GITHUB_EVENT_PATH: '/unscoped/event.json' },
    encoding: 'utf8'
  });
  assert.equal(output.trim(), `trusted categoryApprove.mts\n${directory}/category-approve-event.json`);
});
