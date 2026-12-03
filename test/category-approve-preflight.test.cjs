const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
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
const workflowRun = {
  name: 'Commit Workflow',
  head_sha: 'abc123',
  head_repository: { full_name: 'forcedotcom/salesforcedx-vscode' },
  pull_requests: []
};
const completionContext = changes => ({
  ...context,
  payload: { action: 'completed', workflow_run: { ...workflowRun, ...changes } }
});

const fixture = (overrides = {}) => {
  const calls = [];
  const github = {
    graphql: async query => {
      calls.push('graphql');
      assert.match(query, /state title body baseRefName/);
      return { repository: { pullRequest: overrides.pull ?? pull } };
    },
    paginate: async (route, args) => {
      calls.push(route);
      if (route.endsWith('/files')) return overrides.files ?? [{ filename: 'README.md' }];
      if (route.endsWith('/reviews')) return overrides.reviews ?? [];
      if (route.endsWith('/check-runs')) return overrides.runs ?? greenChecks;
      if (route.endsWith('/pulls')) {
        assert.equal(args.commit_sha, 'abc123');
        return overrides.pulls ?? [];
      }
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

test('only explicitly skipped validation with the current title/body marker passes preflight', async () => {
  for (const marker of [undefined, 'unrelated', '[skip-validate-pr]', 'docs [SKIP-VALIDATE-PR]']) {
    for (const field of ['title', 'body']) {
      for (const conclusion of ['success', 'skipped', undefined, 'failure', 'cancelled', 'missing']) {
        const runs = greenChecks.flatMap(run =>
          run.name !== 'pr-validation / pr-validation'
            ? [run]
            : conclusion === 'missing'
              ? []
              : [{ ...run, conclusion: conclusion ?? null, status: conclusion ? 'completed' : 'in_progress' }]
        );
        const { github } = fixture({ pull: { ...pull, [field]: marker }, runs });
        assert.equal(
          await preflight({ github, context }),
          conclusion === 'success' ||
            (conclusion === 'skipped' && marker?.toLowerCase().includes('[skip-validate-pr]')) === true,
          JSON.stringify({ field, marker, conclusion })
        );
      }
    }
  }
});

test('the validation marker cannot excuse another skipped required check', async () => {
  for (const name of REQUIRED_CHECKS.slice(1)) {
    const { github } = fixture({
      pull: { ...pull, body: '[skip-validate-pr]' },
      runs: greenChecks.map(run => (run.name === name ? { ...run, conclusion: 'skipped' } : run))
    });
    assert.equal(await preflight({ github, context }), false, name);
  }
});

test('push workflow completion without attached PRs resolves the completed SHA to open develop PRs', async () => {
  const { github, calls } = fixture({
    pulls: [
      { number: 8314, base: { ref: 'develop' }, state: 'open' },
      { number: 8315, base: { ref: 'main' }, state: 'open' },
      { number: 8316, base: { ref: 'develop' }, state: 'closed' }
    ]
  });
  assert.equal(await preflight({ github, context: completionContext({}) }), true);
  assert.equal(calls.filter(route => route === 'graphql').length, 1);
});

test('workflow completions use attached PRs but ignore stale heads before fetching CI or membership', async () => {
  for (const pull_requests of [[], [{ number: 8314 }]]) {
    const { github, calls } = fixture({
      pulls: [{ number: 8314, base: { ref: 'develop' }, state: 'open' }],
      pull: { ...pull, headRefOid: 'new-head' }
    });
    assert.equal(await preflight({ github, context: completionContext({ pull_requests }) }), false);
    assert.equal(
      calls.some(route => route.includes('/memberships/') || route.endsWith('/check-runs')),
      false
    );
  }
});

test('fork, missing repository, own workflow, and incomplete workflow events are rejected without API calls', async () => {
  for (const eventContext of [
    completionContext({ head_repository: { full_name: 'fork/repo' } }),
    completionContext({ head_repository: undefined }),
    completionContext({ head_repository: null }),
    completionContext({ name: 'Category Approve' }),
    { ...completionContext({}), payload: { action: 'in_progress', workflow_run: workflowRun } }
  ]) {
    const { github, calls } = fixture();
    assert.equal(await preflight({ github, context: eventContext }), false);
    assert.deepEqual(calls, []);
  }
});

test('workflow retries deduplicate approvals and still run to dismiss on a subsequent failure', async () => {
  for (const conclusion of ['success', 'failure']) {
    const { github } = fixture({
      reviews: [{ user: { login: BOT_LOGIN }, state: 'APPROVED', commit_id: 'abc123' }],
      runs: greenChecks.map(run => ({ ...run, conclusion }))
    });
    assert.equal(
      await preflight({ github, context: completionContext({ pull_requests: [{ number: 8314 }] }) }),
      conclusion === 'failure'
    );
  }
});

test('workflow completion subscriptions name actual CI workflows, never Category Approve', () => {
  const directory = join(__dirname, '../.github/workflows');
  const workflows = readdirSync(directory)
    .filter(name => /\.ya?ml$/.test(name))
    .map(name => parse(readFileSync(join(directory, name), 'utf8')));
  const workflow = workflows.find(workflow => workflow.name === 'Category Approve');
  assert.deepEqual(workflow.on.workflow_run.types, ['completed']);
  assert.deepEqual(workflow.on.check_run.types, ['completed']);
  assert.ok(workflow.on.workflow_run.workflows.includes('Validate PR'));
  assert.ok(workflow.on.workflow_run.workflows.includes('Commit Workflow'));
  for (const name of workflow.on.workflow_run.workflows) {
    assert.ok(
      workflows.some(workflow => workflow.name === name),
      name
    );
    assert.notEqual(name, workflow.name);
  }
  // Every standalone push CI workflow can be the last pending check.
  for (const ci of workflows.filter(workflow => workflow.on?.push?.['branches-ignore']?.includes('develop'))) {
    assert.ok(workflow.on.workflow_run.workflows.includes(ci.name), ci.name);
  }
  assert.match(workflow.jobs['category-approve'].if, /workflow_run\.head_repository\.full_name == github.repository/);
});

test('bot approval reviews do not start the job', () => {
  const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
  assert.match(workflow.jobs['category-approve'].if, /github\.event\.review\.user\.login != 'svc-idee-bot'/);
});

test('all event types serialize by head SHA without cancelling approval or dismissal', () => {
  const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
  const job = workflow.jobs['category-approve'];
  assert.equal(workflow.concurrency, undefined);
  assert.equal(workflow.jobs['resolve-pulls'], undefined);
  assert.equal(job.needs, undefined);
  assert.equal(job.strategy, undefined);
  assert.deepEqual(job.concurrency, {
    group:
      'category-approve-${{ github.event.workflow_run.head_sha || github.event.pull_request.head.sha || github.event.check_run.head_sha || github.run_id }}',
    'cancel-in-progress': false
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
    assert.equal(moduleName, '/workspace/scripts/category-approve-preflight.cjs');
    return preflight;
  };
  assert.equal(
    await run(
      requireTrusted,
      { env: { RUNNER_TEMP: '/runner', GITHUB_WORKSPACE: '/workspace' } },
      github,
      scopedContext
    ),
    true
  );
  assert.deepEqual(visited, [8314, 8315]);
  assert.deepEqual(savedPayload, checkRunPayload);
});

test(
  'dependency retries install in the single trusted checkout and propagate failures',
  { skip: process.platform === 'win32' && 'Tests the Ubuntu-only workflow Bash command' },
  t => {
    const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/categoryApprove.yml'), 'utf8'));
    const install = workflow.jobs['category-approve'].steps.find(
      step => step.name === 'Install trusted approver dependencies'
    );
    assert.equal(install.if, "steps.preflight.outputs.result == 'true'");
    assert.equal(install.with, undefined);
    const action = parse(readFileSync(join(__dirname, '..', install.uses, 'action.yml'), 'utf8'));
    assert.equal(action.inputs['working-directory'].default, '.');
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
        cwd: trusted,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          PNPM_INSTALL_WORKING_DIRECTORY: action.inputs['working-directory'].default,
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
  await assert.rejects(
    run(absent, { env: { RUNNER_TEMP: '/runner', GITHUB_WORKSPACE: '/workspace' } }, {}, context),
    /unexpected require \/workspace\/scripts\/category-approve-preflight\.cjs/
  );
});

test('workflow runs only trusted categoryApprove.mts', t => {
  const directory = mkdtempSync(join(tmpdir(), 'category-approve-workflow-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const scripts = join(directory, 'scripts');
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
    cwd: directory,
    env: { ...process.env, RUNNER_TEMP: directory, GITHUB_EVENT_PATH: '/unscoped/event.json' },
    encoding: 'utf8'
  });
  assert.equal(output.trim(), `trusted categoryApprove.mts\n${directory}/category-approve-event.json`);
});
