/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Schema } from 'effect';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import policies from '../.github/actions-event-policies.json' with { type: 'json' };

const Workflow = Schema.Struct({
  on: Schema.Record({
    key: Schema.String,
    value: Schema.Struct({ types: Schema.optional(Schema.Array(Schema.String)) })
  }),
  jobs: Schema.Record({
    key: Schema.String,
    value: Schema.Struct({
      if: Schema.optional(Schema.String),
      needs: Schema.optional(Schema.String),
      uses: Schema.optional(Schema.String),
      steps: Schema.optional(
        Schema.Array(
          Schema.Struct({
            uses: Schema.optional(Schema.String),
            with: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
            run: Schema.optional(Schema.String)
          })
        )
      )
    })
  })
});

describe('privileged PR event policies', () => {
  it('allows only the three reviewed workflow paths', () => {
    expect(policies.flatMap(policy => policy.conditions.workflow_path.include).toSorted()).toEqual([
      '.github/workflows/aiAutoApprove.yml',
      '.github/workflows/manual-test-plan-videos.yml',
      '.github/workflows/tagPendingRelease.yml'
    ]);
  });

  it.each(policies)('$name preserves every configured trigger without widening workflow scope', policy => {
    expect(policy.enforcement).toBe('active');
    expect(policy.conditions.workflow_path.exclude).toEqual([]);
    expect(policy.conditions.workflow_path.include).toHaveLength(1);
    const path = policy.conditions.workflow_path.include[0];
    const workflow = Schema.decodeUnknownSync(Workflow)(parse(readFileSync(path, 'utf8')));
    expect(policy.rules).toEqual([
      {
        type: 'restrict_action_events',
        parameters: { allowed_events: Object.keys(workflow.on) }
      }
    ]);
    expect(workflow.on.pull_request_target.types).toEqual([
      path.endsWith('tagPendingRelease.yml') ? 'closed' : 'synchronize'
    ]);
    expect(workflow.on).not.toHaveProperty('pull_request');
  });

  it.each(policies)('$name never checks out a PR ref or persists checkout credentials', policy => {
    const path = policy.conditions.workflow_path.include[0];
    const workflow = Schema.decodeUnknownSync(Workflow)(parse(readFileSync(path, 'utf8')));
    const steps = Object.values(workflow.jobs).flatMap(job => job.steps ?? []);
    const checkouts = steps.filter(step => step.uses?.startsWith('actions/checkout@'));
    if (path.endsWith('tagPendingRelease.yml')) {
      expect(steps.every(step => step.uses === undefined)).toBe(true);
    } else {
      expect(checkouts.length).toBeGreaterThan(0);
      checkouts.forEach(checkout =>
        expect(checkout.with).toEqual({
          ref: '${{ github.event.repository.default_branch }}',
          'persist-credentials': false
        })
      );
    }
    steps
      .flatMap(step => (step.run === undefined ? [] : [step.run]))
      .forEach(run => expect(run).not.toMatch(/\$\{\{\s*github\.event\.(pull_request|comment|issue)/));
  });

  it('labels only merged PRs, not PRs closed without merging', () => {
    const workflow = Schema.decodeUnknownSync(Workflow)(
      parse(readFileSync('.github/workflows/tagPendingRelease.yml', 'utf8'))
    );
    const condition = Schema.decodeUnknownSync(Schema.String)(workflow.jobs['tag-pending-release'].if);
    [true, false].forEach(merged =>
      expect(runInNewContext(condition, { github: { event: { pull_request: { merged } } } })).toBe(merged)
    );
  });

  it.each(['aiAutoApprove.yml', 'manual-test-plan-videos.yml'])(
    '%s gates checkout and custom secrets on metadata resolution',
    file => {
      const workflow = Schema.decodeUnknownSync(Workflow)(parse(readFileSync(`.github/workflows/${file}`, 'utf8')));
      expect(workflow.jobs['same-repo'].uses).toBe('./.github/workflows/same-repo-pr.yml');
      const job = workflow.jobs[file === 'aiAutoApprove.yml' ? 'approve' : 'resolve'];
      expect(job.needs).toBe('same-repo');
      expect(job.if).toContain("needs.same-repo.outputs.allowed == 'true'");
      if (file === 'manual-test-plan-videos.yml') expect(workflow.jobs.videos.needs).toBe('resolve');
    }
  );

  it.each(['pull_request_target', 'issue_comment', 'check_suite', 'workflow_run', 'workflow_dispatch'])(
    '%s allows same-repository heads only, before checkout or custom secrets',
    async eventName => {
      const gate = Schema.decodeUnknownSync(
        Schema.Struct({
          permissions: Schema.Record({ key: Schema.String, value: Schema.String }),
          jobs: Schema.Struct({
            resolve: Schema.Struct({
              steps: Schema.Array(
                Schema.Struct({
                  uses: Schema.String,
                  with: Schema.Struct({ script: Schema.String })
                })
              )
            })
          })
        })
      )(parse(readFileSync('.github/workflows/same-repo-pr.yml', 'utf8')));
      expect(Object.values(gate.permissions).every(permission => permission === 'read')).toBe(true);
      expect(gate.jobs.resolve.steps).toHaveLength(1);
      expect(gate.jobs.resolve.steps[0].uses).toBe('actions/github-script@v7');
      const repository = 'forcedotcom/salesforcedx-vscode';
      for (const scenario of [
        { headRepository: repository, ref: 'refs/heads/develop', origin: repository, allowed: true },
        { headRepository: 'someone/fork', ref: 'refs/heads/develop', origin: repository, allowed: false },
        { headRepository: undefined, ref: 'refs/heads/develop', origin: repository, allowed: false },
        {
          headRepository: repository,
          ref: 'refs/heads/feature',
          origin: repository,
          allowed: eventName !== 'workflow_dispatch'
        },
        {
          headRepository: repository,
          ref: 'refs/heads/develop',
          origin: 'someone/fork',
          allowed: eventName !== 'workflow_run'
        }
      ]) {
        const { headRepository, ref, origin, allowed } = scenario;
        const outputs: Record<string, string> = {};
        const completed = { head_sha: 'sha', head_repository: { full_name: origin } };
        await runInNewContext(`(async () => { ${gate.jobs.resolve.steps[0].with.script} })()`, {
          core: {
            setOutput: (key: string, value: string) => {
              outputs[key] = value;
            }
          },
          context: {
            eventName,
            ref,
            repo: { owner: 'forcedotcom', repo: 'salesforcedx-vscode' },
            payload: {
              repository: { default_branch: 'develop' },
              ...(eventName === 'pull_request_target' ? { pull_request: { number: 1 } } : {}),
              ...(eventName === 'issue_comment' ? { issue: { number: 1 } } : {}),
              ...(eventName === 'workflow_dispatch' ? { inputs: { pull_number: '1' } } : {}),
              ...(eventName === 'workflow_run' ? { workflow_run: completed } : {}),
              ...(eventName === 'check_suite' ? { check_suite: { head_sha: 'sha' } } : {})
            }
          },
          github: {
            paginate: () => Promise.resolve([{ number: 1 }]),
            rest: {
              repos: { listPullRequestsAssociatedWithCommit: 'list' },
              pulls: {
                get: () =>
                  Promise.resolve({
                    data: {
                      state: 'open',
                      head: { repo: headRepository === undefined ? undefined : { full_name: headRepository } },
                      base: { repo: { full_name: repository } }
                    }
                  })
              }
            }
          }
        });
        expect(outputs.allowed).toBe(String(allowed));
      }
    }
  );
});
