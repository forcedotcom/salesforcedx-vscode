/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import { isNull } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';

const WorkflowRunHeadRepository = Schema.Struct({ full_name: Schema.String });
const OptionalWorkflowRunHeadRepository = Schema.NullOr(WorkflowRunHeadRepository).pipe(
  Schema.decodeTo(Schema.UndefinedOr(WorkflowRunHeadRepository), {
    decode: SchemaGetter.transform(value => (isNull(value) ? undefined : value)),
    encode: SchemaGetter.transform(value => value ?? null)
  })
);

const PullRequestNumber = Schema.Struct({ number: Schema.Number });
const CheckPayload = Schema.Struct({
  name: Schema.optional(Schema.String),
  head_sha: Schema.optional(Schema.String),
  pull_requests: Schema.Array(PullRequestNumber).pipe(Schema.optional)
});

const CheckEventSchema = Schema.Struct({
  action: Schema.optional(Schema.String),
  check_run: Schema.optional(CheckPayload),
  check_suite: Schema.optional(CheckPayload),
  workflow_run: Schema.optional(
    Schema.Struct({
      ...CheckPayload.fields,
      name: Schema.String,
      head_sha: Schema.String,
      head_repository: Schema.optional(OptionalWorkflowRunHeadRepository)
    })
  ),
  pull_request: Schema.optional(
    Schema.Struct({ ...PullRequestNumber.fields, head: Schema.optional(Schema.Struct({ sha: Schema.String })) })
  )
});

const IssueCommentEventSchema = Schema.Struct({
  comment: Schema.NullOr(
    Schema.Struct({
      body: Schema.NullOr(Schema.String).pipe(Schema.optional),
      user: Schema.NullOr(Schema.Struct({ login: Schema.NullOr(Schema.String).pipe(Schema.optional) })).pipe(
        Schema.optional
      )
    })
  ).pipe(Schema.optional),
  issue: Schema.NullOr(Schema.Struct({ number: Schema.Number, pull_request: Schema.optional(Schema.Unknown) })).pipe(
    Schema.optional
  )
});

const PullRequestEventSchema = Schema.Struct({ pull_request: PullRequestNumber });

const PullRequestAssociation = Schema.Struct({
  number: Schema.Number,
  base: Schema.Struct({ repo: Schema.Struct({ id: Schema.Number }) })
});

const CompletedChecksEventSchema = Schema.Struct({
  check_suite: Schema.optional(
    Schema.Struct({
      head_sha: Schema.String,
      pull_requests: Schema.Array(PullRequestAssociation)
    })
  ),
  workflow_run: Schema.optional(
    Schema.Struct({
      head_sha: Schema.String,
      pull_requests: Schema.Array(PullRequestAssociation)
    })
  )
});

const SynchronizeEventSchema = Schema.Struct({
  action: Schema.String,
  pull_request: PullRequestNumber
});

export type CheckEvent = typeof CheckEventSchema.Type;
export type CompletedChecksEvent = typeof CompletedChecksEventSchema.Type;
export type SynchronizeEvent = typeof SynchronizeEventSchema.Type;

/** Read and validate the JSON payload at GITHUB_EVENT_PATH. */
const readActionsEvent = Effect.fn('GitHub.readActionsEvent')(function* <S extends Schema.Constraint>(
  eventPath: string,
  schema: S
) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .readFileString(eventPath)
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(schema))));
});

export const readCheckEvent = (eventPath: string) => readActionsEvent(eventPath, CheckEventSchema);
export const readCompletedChecksEvent = (eventPath: string) => readActionsEvent(eventPath, CompletedChecksEventSchema);
export const readIssueCommentEvent = (eventPath: string) => readActionsEvent(eventPath, IssueCommentEventSchema);
export const readPullRequestEvent = (eventPath: string) => readActionsEvent(eventPath, PullRequestEventSchema);
export const readSynchronizeEvent = (eventPath: string) => readActionsEvent(eventPath, SynchronizeEventSchema);

export const readWorkflowDispatchEvent = <S extends Schema.Constraint>(eventPath: string, inputs: S) =>
  readActionsEvent(eventPath, Schema.Struct({ inputs }));
