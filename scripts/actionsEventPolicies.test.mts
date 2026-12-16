/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Schema } from 'effect';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import policies from '../.github/actions-event-policies.json' with { type: 'json' };

const workflow = (file: string) =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      on: Schema.Record(Schema.String, Schema.Unknown),
      jobs: Schema.Record(
        Schema.String,
        Schema.Struct({
          if: Schema.optional(Schema.String),
          steps: Schema.Array(
            Schema.Struct({
              if: Schema.optional(Schema.String),
              uses: Schema.optional(Schema.String),
              with: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
              env: Schema.optional(Schema.Record(Schema.String, Schema.String))
            })
          )
        })
      )
    })
  )(parse(readFileSync(`.github/workflows/${file}`, 'utf8')));

it('scopes event allowances to the three privileged workflows and preserves their triggers', () => {
  expect(policies.flatMap(policy => policy.conditions.workflow_path.include).toSorted()).toEqual([
    '.github/workflows/aiAutoApprove.yml',
    '.github/workflows/manual-test-plan-videos.yml',
    '.github/workflows/tagPendingRelease.yml'
  ]);
  for (const policy of policies) {
    expect(policy.enforcement).toBe('active');
    expect(policy.conditions.workflow_path.exclude).toEqual([]);
    expect(policy.rules[0].parameters.allowed_events).toEqual(
      Object.keys(workflow(policy.conditions.workflow_path.include[0].split('/').at(-1)!).on)
    );
  }
});

it.each(['issue_comment', 'pull_request_target', 'check_suite', 'workflow_run'])(
  '%s resolves approval candidates individually before custom secrets',
  async eventName => {
    const steps = workflow('aiAutoApprove.yml').jobs.approve.steps;
    const script = Schema.decodeUnknownSync(Schema.String)(steps[0].with?.script);
    expect(steps[0].env).toBeUndefined();
    expect(steps.slice(1).every(step => step.if === "steps.resolve.outputs.allowed == 'true'")).toBe(true);
    const scenarios: (string | undefined)[][] = [
      [],
      ['fork/repo'],
      [undefined],
      ['forcedotcom/salesforcedx-vscode'],
      ['fork/repo', 'forcedotcom/salesforcedx-vscode']
    ];
    for (const heads of scenarios) {
      let allowed = false;
      let commitLookups = 0;
      await runInNewContext(`(async () => { ${script} })()`, {
        context: {
          repo: { owner: 'forcedotcom', repo: 'salesforcedx-vscode' },
          payload: {
            repository: { id: 1 },
            ...(eventName === 'issue_comment' ? { issue: { number: 1 } } : {}),
            ...(eventName === 'pull_request_target' ? { pull_request: { number: 1 } } : {}),
            [eventName]: {
              head_sha: 'sha',
              pull_requests: heads.map((_, i) => ({ number: i + 1, base: { repo: { id: 1 } } }))
            }
          }
        },
        core: {
          setOutput: () => {
            allowed = true;
          }
        },
        github: {
          paginate: (_route: string, parameters: { commit_sha: string }) => {
            expect(parameters.commit_sha).toBe('sha');
            commitLookups++;
            return Promise.resolve(heads.map((_, i) => ({ number: i + 1, base: { repo: { id: 1 } } })));
          },
          rest: {
            pulls: {
              get: ({ pull_number }: { pull_number: number }) =>
                Promise.resolve({
                  data: {
                    state: 'open',
                    head: { sha: 'sha', repo: { full_name: heads[pull_number - 1] } }
                  }
                })
            }
          }
        }
      });
      expect(allowed).toBe(
        (eventName === 'issue_comment' || eventName === 'pull_request_target' ? heads.slice(0, 1) : heads).includes(
          'forcedotcom/salesforcedx-vscode'
        )
      );
      expect(commitLookups).toBe(eventName === 'check_suite' || eventName === 'workflow_run' ? 1 : 0);
    }
  }
);

it('resolves Category Approve completions with empty associations only for current same-repository heads', async () => {
  const script = Schema.decodeUnknownSync(Schema.String)(
    workflow('aiAutoApprove.yml').jobs.approve.steps[0].with?.script
  );
  for (const sha of ['completed-head', 'new-head']) {
    let allowed = false;
    await runInNewContext(`(async () => { ${script} })()`, {
      context: {
        repo: { owner: 'forcedotcom', repo: 'salesforcedx-vscode' },
        payload: {
          repository: { id: 1 },
          workflow_run: { name: 'Category Approve', head_sha: 'completed-head', pull_requests: [] }
        }
      },
      core: { setOutput: () => (allowed = true) },
      github: {
        paginate: (_route: string, parameters: { commit_sha: string }) => {
          expect(parameters.commit_sha).toBe('completed-head');
          return Promise.resolve([{ number: 8748, base: { repo: { id: 1 } } }]);
        },
        rest: {
          pulls: {
            get: ({ pull_number }: { pull_number: number }) => {
              expect(pull_number).toBe(8748);
              return Promise.resolve({
                data: { state: 'open', head: { sha, repo: { full_name: 'forcedotcom/salesforcedx-vscode' } } }
              });
            }
          }
        }
      }
    });
    expect(allowed).toBe(sha === 'completed-head');
  }
});

it('resolves videos without custom secrets and checks out only trusted code', () => {
  expect(workflow('manual-test-plan-videos.yml').jobs.resolve.steps.at(-1)?.env).toEqual({
    GITHUB_TOKEN: '${{ github.token }}'
  });
  for (const file of ['aiAutoApprove.yml', 'manual-test-plan-videos.yml']) {
    for (const step of Object.values(workflow(file).jobs).flatMap(job => job.steps)) {
      if (step.uses?.startsWith('actions/checkout@'))
        expect(step.with).toEqual({
          ref: '${{ github.event.repository.default_branch }}',
          'persist-credentials': false
        });
    }
  }
  expect(workflow('tagPendingRelease.yml').jobs['tag-pending-release'].if).toBe(
    'github.event.pull_request.merged == true'
  );
});

it('rejects ordinary comments and fork-origin completions before resolution', () => {
  const repository = 'forcedotcom/salesforcedx-vscode';
  const eligible = (file: string, eventName: string, event: unknown) =>
    Boolean(
      runInNewContext(workflow(file).jobs[file === 'aiAutoApprove.yml' ? 'approve' : 'resolve'].if!, {
        github: { event_name: eventName, event, repository }
      })
    );
  expect(eligible('aiAutoApprove.yml', 'issue_comment', { issue: {}, comment: { body: '/ai-auto approve' } })).toBe(
    false
  );
  for (const file of ['aiAutoApprove.yml', 'manual-test-plan-videos.yml']) {
    for (const origin of [repository, 'fork/repo']) {
      expect(eligible(file, 'workflow_run', { workflow_run: { head_repository: { full_name: origin } } })).toBe(
        origin === repository
      );
      expect(
        eligible(file, 'check_suite', { repository: { full_name: origin }, check_suite: { head_branch: 'feature' } })
      ).toBe(origin === repository);
      expect(eligible(file, 'pull_request_target', { pull_request: { head: { repo: { full_name: origin } } } })).toBe(
        origin === repository
      );
    }
    expect(
      eligible(file, 'check_suite', { repository: { full_name: repository }, check_suite: { head_branch: null } })
    ).toBe(false);
  }
});
