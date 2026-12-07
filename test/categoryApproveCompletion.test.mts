import * as NodeServices from '@effect/platform-node/NodeServices';
import { GitHubLayer, type CheckEvent } from '@salesforce/octokit-effect';
import { ConfigProvider, Effect, Layer } from 'effect';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { onePull, pullNumbers } from '../scripts/categoryApprove.mts';
import { REQUIRED_CHECKS } from '../scripts/shared/categoryGates.cjs';
import { approved, file, green, pull } from './categoryApproveFixtures.mts';
import { commands, nodeCommand } from './ciAiFixtures.mts';

const policy = readFileSync(new URL('../APPROVAL_POLICY.md', import.meta.url), 'utf8');

test('workflow completion discovery uses its SHA when PR arrays are empty and rejects untrusted/self events', async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    requests.push(String(input));
    return Response.json([
      { number: 12, base: { ref: 'develop' }, state: 'open' },
      { number: 13, base: { ref: 'main' }, state: 'open' },
      { number: 14, base: { ref: 'develop' }, state: 'closed' }
    ]);
  });
  const event: CheckEvent = {
    action: 'completed',
    workflow_run: {
      name: 'Commit Workflow',
      head_sha: 'abc123',
      head_repository: { full_name: 'forcedotcom/salesforcedx-vscode' },
      pull_requests: []
    }
  };
  const run = (payload: CheckEvent) =>
    pullNumbers('forcedotcom', 'salesforcedx-vscode', payload).pipe(
      Effect.provide(GitHubLayer),
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord({ IDEE_GH_TOKEN: 'test-token' }))),
      Effect.runPromise
    );
  assert.deepEqual(await run(event), [12]);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /\/commits\/abc123\/pulls/);
  const workflow = event.workflow_run!;
  for (const payload of [
    { ...event, workflow_run: { ...workflow, pull_requests: [{ number: 12 }] } },
    { ...event, workflow_run: { ...workflow, head_repository: { full_name: 'fork/repo' } } },
    { ...event, workflow_run: { ...workflow, head_repository: undefined } },
    { ...event, workflow_run: { ...workflow, name: 'Category Approve' } },
    { ...event, action: 'in_progress' }
  ]) {
    assert.deepEqual(await run(payload), payload.workflow_run?.pull_requests?.length ? [12] : []);
  }
  assert.equal(requests.length, 1);
});

for (const scenario of [
  'approve tests',
  'pending',
  'duplicate',
  'dismiss',
  'stale event',
  'head moved',
  'marker removed',
  'approved during classification',
  'failed during classification'
] as const) {
  test(`completion-driven approver: ${scenario}`, async t => {
    const writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
    const gitCommands: ReadonlyArray<string>[] = [];
    let pullReads = 0;
    let reviewReads = 0;
    let checkReads = 0;
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      let data: unknown;
      if (url.pathname === '/graphql') {
        pullReads += 1;
        data = {
          data: {
            repository: {
              pullRequest: {
                ...pull,
                title: 'Update tests',
                body: scenario === 'marker removed' && pullReads > 1 ? 'marker removed' : '[skip-validate-pr]',
                headRefOid: scenario === 'head moved' && pullReads > 1 ? 'new-head' : pull.headRefOid
              }
            }
          }
        };
      } else if (init?.method === 'POST' || init?.method === 'PUT') {
        writes.push({ method: init.method, path: url.pathname, body: JSON.parse(String(init.body)) });
        data = {};
      } else if (url.pathname.endsWith('/files')) {
        data = [
          {
            ...file('packages/salesforcedx-vscode-org/test/playwright/specs/orgPicker.desktop.spec.ts'),
            patch:
              '@@ -1,3 +1,2 @@\n-assert.equal(value, 1);\n-assert.equal(count, 2);\n+assert.ok(count);\n assert.ok(value);'
          }
        ];
      } else if (url.pathname.endsWith('/reviews')) {
        reviewReads += 1;
        data =
          ['duplicate', 'dismiss'].includes(scenario) ||
          (reviewReads > 1 && ['approved during classification', 'failed during classification'].includes(scenario))
            ? [approved]
            : [];
      } else if (url.pathname.includes('/memberships/')) {
        data = { state: 'active' };
      } else if (url.pathname.endsWith('/status')) {
        data = { state: 'success', statuses: [] };
      } else if (url.pathname.endsWith('/check-runs')) {
        checkReads += 1;
        const check_runs = REQUIRED_CHECKS.map(name => ({
          ...green,
          name,
          status: scenario === 'pending' ? 'in_progress' : 'completed',
          conclusion:
            scenario === 'dismiss' || (scenario === 'failed during classification' && checkReads > 1)
              ? 'failure'
              : scenario === 'pending'
                ? null
                : name === REQUIRED_CHECKS[0]
                  ? 'skipped'
                  : 'success'
        }));
        data = { total_count: check_runs.length, check_runs };
      } else {
        assert.fail(`Unexpected request ${url}`);
      }
      const response = Response.json(data);
      Object.defineProperty(response, 'url', { value: String(url) });
      return response;
    });
    await onePull(
      'forcedotcom',
      'salesforcedx-vscode',
      12,
      '9',
      scenario === 'stale event' ? 'old-head' : 'abc123'
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          GitHubLayer,
          commands(command => {
            assert.equal(command.command, 'git');
            const args = command.args.map(arg => {
              assert.ok(typeof arg === 'string');
              return arg;
            });
            gitCommands.push(args);
            assert.notEqual(args[0], 'checkout', 'PR code must never be checked out');
            assert.ok(['fetch', 'show'].includes(args[0]));
            return nodeCommand(
              command,
              `process.stdout.write(${JSON.stringify(command.args[0] === 'show' ? policy : '')})`
            );
          }).pipe(Layer.provideMerge(NodeServices.layer))
        )
      ),
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord({ IDEE_GH_TOKEN: 'test-token' }))),
      Effect.runPromise
    );
    if (scenario === 'approve tests') {
      assert.equal(writes.length, 1);
      assert.equal(writes[0].method, 'POST');
      assert.equal(writes[0].body.event, 'APPROVE');
      assert.equal(writes[0].body.commit_id, 'abc123');
      assert.match(String(writes[0].body.body), /tests-only/);
      assert.deepEqual(gitCommands[0], ['fetch', 'origin', 'abc123']);
    } else if (scenario === 'dismiss' || scenario === 'failed during classification') {
      assert.equal(writes.length, 1);
      assert.equal(writes[0].method, 'PUT');
      assert.match(writes[0].path, /\/reviews\/1\/dismissals$/);
    } else {
      assert.deepEqual(writes, []);
    }
    if (scenario === 'stale event') {
      assert.equal(pullReads, 1);
      assert.equal(checkReads, 0);
      assert.deepEqual(gitCommands, []);
    }
  });
}
