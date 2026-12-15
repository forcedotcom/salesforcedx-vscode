/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { VideoTarget } from './videoManifest.mts';
import type { WorkflowArtifact, WorkflowRun, WorkflowRunJob } from '@salesforce/octokit-effect';
import { Effect, Schema } from 'effect';
import * as FileSystem from 'effect/FileSystem';
import { parse } from 'yaml';

const Step = Schema.Struct({
  uses: Schema.optional(Schema.String),
  with: Schema.optional(Schema.Record(Schema.String, Schema.Unknown))
});
const Matrix = Schema.StructWithRest(
  Schema.Struct({ include: Schema.Record(Schema.String, Schema.String).pipe(Schema.Array, Schema.optional) }),
  [Schema.Record(Schema.String.check(Schema.makeFilter(key => key !== 'include')), Schema.Array(Schema.String))]
);
export const Workflow = Schema.Struct({
  name: Schema.String,
  jobs: Schema.Record(
    Schema.String,
    Schema.Struct({
      name: Schema.optional(Schema.String),
      strategy: Schema.optional(Schema.Struct({ matrix: Matrix })),
      steps: Step.pipe(Schema.Array, Schema.optional)
    })
  )
});

export const parseWorkflow = (text: string) =>
  Effect.try((): unknown => parse(text)).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Workflow)));

/** Read workflow data from the caller's checkout. */
export const readWorkflow = Effect.fn('videoTargets.readWorkflow')(function* (path: string) {
  return yield* FileSystem.FileSystem.pipe(
    Effect.flatMap(fs => fs.readFileString(path)),
    Effect.flatMap(parseWorkflow)
  );
});

const expand = (template: string, matrix: Readonly<Record<string, string>>) =>
  template.replaceAll(/\$\{\{\s*matrix\.(\w+)\s*\}\}/g, (match, key: string) => matrix[key] ?? match);

/** Resolve artifact names from trusted workflow inputs, including every matrix combination. */
export const targetLanes = (workflow: typeof Workflow.Type, target: VideoTarget) => {
  if (workflow.name !== target.workflow) return [];
  const job = workflow.jobs[target.job];
  const steps = job?.steps ?? [];
  const action = steps.find(step => step.uses?.endsWith('/.github/actions/playwright-e2e'))?.with;
  const uploads = steps.filter(step => step.uses?.startsWith('actions/upload-artifact@')).map(step => step.with);
  const report =
    action?.['report-name'] ?? uploads.find(step => String(step?.path).endsWith('/playwright-report'))?.name;
  const results = action?.['results-name'] ?? uploads.find(step => String(step?.path).endsWith('/test-results'))?.name;
  const workspace = action?.workspace ?? uploads.find(step => String(step?.path).endsWith('/test-results'))?.path;
  if (
    !Schema.is(Schema.NonEmptyString)(report) ||
    !Schema.is(Schema.NonEmptyString)(results) ||
    !Schema.is(Schema.NonEmptyString)(workspace)
  )
    return [];
  const { include = [], ...axes } = job?.strategy?.matrix ?? {};
  const matrices = Object.entries(axes).reduce<Readonly<Record<string, string>>[]>(
    (rows, [key, values]) => rows.flatMap(row => values.map(value => ({ ...row, [key]: value }))),
    [{}]
  );
  return matrices.flatMap(baseRow => {
    const matrix = include.reduce((row, entry) => {
      const keys = Object.keys(baseRow).filter(key => Object.hasOwn(entry, key));
      return keys.length > 0 && keys.every(key => baseRow[key] === entry[key]) ? { ...row, ...entry } : row;
    }, baseRow);
    const expandedWorkspace = expand(workspace, matrix).replace(/\/test-results$/, '');
    const values = Object.values(baseRow);
    const name =
      job?.name === undefined
        ? `${target.job}${values.length === 0 ? '' : ` (${values.join(', ')})`}`
        : expand(job.name, matrix);
    return target.spec.startsWith(`${expandedWorkspace}/test/playwright/`) && !target.spec.split('/').includes('..')
      ? [{ name, report: expand(report, matrix), results: expand(results, matrix) }]
      : [];
  });
};

export const latestTargetRun = (runs: readonly WorkflowRun[], sha: string, workflow: string) =>
  runs.filter(run => run.head_sha === sha && run.name === workflow).toSorted((a, b) => b.id - a.id)[0];

/** Reruns can leave identically named artifacts. Match each job attempt's upload window. */
export const jobArtifact = (artifacts: readonly WorkflowArtifact[], name: string, sha: string, job: WorkflowRunJob) =>
  artifacts
    .filter(
      artifact =>
        artifact.name === name &&
        !artifact.expired &&
        artifact.workflow_run?.head_sha === sha &&
        job.started_at !== undefined &&
        job.started_at !== null &&
        job.completed_at !== undefined &&
        job.completed_at !== null &&
        Date.parse(artifact.created_at) >= Date.parse(job.started_at) &&
        Date.parse(artifact.created_at) <= Date.parse(job.completed_at)
    )
    .toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0];
