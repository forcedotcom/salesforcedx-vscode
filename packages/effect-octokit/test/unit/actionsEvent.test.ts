/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCheckEvent, readWorkflowDispatchEvent } from '../../src/github.js';

describe('check completion events', () => {
  it.each([
    { check_run: { name: 'external', head_sha: 'head', pull_requests: [{ number: 12 }] } },
    { check_suite: { head_sha: 'head', pull_requests: [] } },
    { pull_request: { number: 12, head: { sha: 'head' } }, action: 'edited' },
    {
      action: 'completed',
      workflow_run: {
        name: 'Commit Workflow',
        head_sha: 'head',
        head_repository: { full_name: 'o/r' },
        pull_requests: []
      }
    },
    {
      action: 'completed',
      workflow_run: {
        name: 'Validate PR',
        head_sha: 'head',
        head_repository: { full_name: 'fork/r' },
        pull_requests: [{ number: 12 }]
      }
    }
  ])('preserves completion identity and PR associations: %j', async payload => {
    const directory = mkdtempSync(join(tmpdir(), 'effect-octokit-event-'));
    const eventPath = join(directory, 'event.json');
    writeFileSync(eventPath, JSON.stringify(payload));
    try {
      expect(await readCheckEvent(eventPath).pipe(Effect.provide(NodeServices.layer), Effect.runPromise)).toEqual(
        payload
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('normalizes a deleted workflow head repository without losing the completion SHA', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'effect-octokit-event-'));
    const eventPath = join(directory, 'event.json');
    writeFileSync(
      eventPath,
      JSON.stringify({ workflow_run: { name: 'Commit Workflow', head_sha: 'head', head_repository: null } })
    );
    try {
      const event = await readCheckEvent(eventPath).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
      expect(event.workflow_run?.head_repository).toBeUndefined();
      expect(event.workflow_run?.head_sha).toBe('head');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects a workflow completion without its head SHA', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'effect-octokit-event-'));
    const eventPath = join(directory, 'event.json');
    writeFileSync(eventPath, JSON.stringify({ workflow_run: { name: 'Commit Workflow' } }));
    try {
      await expect(
        readCheckEvent(eventPath).pipe(Effect.provide(NodeServices.layer), Effect.runPromise)
      ).rejects.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('workflow_dispatch event', () => {
  it('decodes caller-provided input schema', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'effect-octokit-event-'));
    const eventPath = join(directory, 'event.json');
    writeFileSync(eventPath, JSON.stringify({ inputs: { pull_number: '8497' } }));
    try {
      const event = await readWorkflowDispatchEvent(eventPath, Schema.Struct({ pull_number: Schema.String })).pipe(
        Effect.provide(NodeServices.layer),
        Effect.runPromise
      );
      expect(event.inputs.pull_number).toBe('8497');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
