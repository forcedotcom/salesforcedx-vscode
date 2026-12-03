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
      steps: Schema.Array(
        Schema.Struct({
          uses: Schema.optional(Schema.String),
          with: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
          run: Schema.optional(Schema.String)
        })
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
    const steps = Object.values(workflow.jobs).flatMap(job => job.steps);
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
});
