/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Octokit } from '@octokit/core';
import type { GraphqlResponseError } from '@octokit/graphql';
import { paginateRest } from '@octokit/plugin-paginate-rest';
import type { RequestError } from '@octokit/request-error';
import { type Endpoints } from '@octokit/types';
import * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as Config from 'effect/Config';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { isError, isNotUndefined, isNullish, isUndefined } from 'effect/Predicate';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';

export { actionsEnvironment } from './actionsEnvironment.js';
export {
  type CheckEvent,
  type CompletedChecksEvent,
  type SynchronizeEvent,
  readCheckEvent,
  readCompletedChecksEvent,
  readIssueCommentEvent,
  readPullRequestEvent,
  readSynchronizeEvent,
  readWorkflowDispatchEvent
} from './actionsEvent.js';

export type PullReview = Endpoints['GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews']['response']['data'][number];
export type CommitStatus =
  Endpoints['GET /repos/{owner}/{repo}/commits/{ref}/status']['response']['data']['statuses'][number];
export type CheckRun =
  Endpoints['GET /repos/{owner}/{repo}/commits/{ref}/check-runs']['response']['data']['check_runs'][number];
export type PullFile = Endpoints['GET /repos/{owner}/{repo}/pulls/{pull_number}/files']['response']['data'][number];
export const WorkflowRunJob = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  conclusion: Schema.NullOr(Schema.String),
  started_at: Schema.NullishOr(Schema.String),
  completed_at: Schema.NullishOr(Schema.String)
});
export type WorkflowRunJob = typeof WorkflowRunJob.Type;

export const WorkflowRun = Schema.Struct({
  id: Schema.Number,
  name: Schema.NullOr(Schema.String),
  path: Schema.String,
  head_sha: Schema.String,
  status: Schema.NullOr(Schema.String),
  conclusion: Schema.NullOr(Schema.String),
  run_attempt: Schema.Number
});
export type WorkflowRun = typeof WorkflowRun.Type;

export const WorkflowArtifact = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  expired: Schema.Boolean,
  created_at: Schema.String,
  workflow_run: Schema.optional(Schema.Struct({ head_sha: Schema.String }))
});
export type WorkflowArtifact = typeof WorkflowArtifact.Type;

export const Release = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean
});
export type Release = typeof Release.Type;

type Check = {
  readonly state?: string;
  readonly status?: string | null;
  readonly conclusion?: string | null;
};

const failed = new Set(['failure', 'cancelled', 'timed_out', 'error', 'action_required', 'startup_failure']);
const running = new Set(['in_progress', 'queued', 'pending', 'waiting', 'requested', 'expected']);
const successful = new Set(['success', 'skipped', 'neutral']);

const outcome = (check: Check) => (check.conclusion ?? check.state ?? 'pending').toLowerCase();

export const hasFailedGitHubCheck = (checks: readonly Check[]) => checks.some(check => failed.has(outcome(check)));

export const allGitHubChecksSuccessful = (checks: readonly Check[]) =>
  checks.length > 0 &&
  checks.every(check => {
    const conclusion = outcome(check);
    return !running.has(conclusion) && !running.has((check.status ?? '').toLowerCase()) && successful.has(conclusion);
  });

export const findApprovedReviewOnHead = (reviews: readonly PullReview[], headSha: string, login: string) =>
  headSha.length === 0
    ? undefined
    : reviews.find(
        review => review.user?.login === login && review.state === 'APPROVED' && review.commit_id === headSha
      );

export const withoutWorkflowRun = (runs: readonly CheckRun[], runId: string) =>
  runs.filter(checkRun => !(checkRun.details_url ?? checkRun.html_url ?? '').includes(`/actions/runs/${runId}/`));

const PaginatedOctokit = Octokit.plugin(paginateRest);
const requestTimeout = Duration.toMillis(Duration.seconds(30));
const maxRateLimitWait = Duration.toMillis(Duration.seconds(60));

type HeadCheck = {
  readonly key: string;
  readonly id: number;
  readonly status?: string;
  readonly state?: string;
  readonly conclusion: string | null;
};

const latestChecks = (checks: readonly HeadCheck[]): readonly HeadCheck[] => [
  ...checks
    .reduce((byKey, check) => {
      const previous = byKey.get(check.key);
      if (isUndefined(previous) || check.id > previous.id) byKey.set(check.key, check);
      return byKey;
    }, new Map<string, HeadCheck>())
    .values()
];

export class GitHubRequestError extends Schema.TaggedError<GitHubRequestError>()('GitHubRequestError', {
  message: Schema.String,
  status: Schema.Number,
  method: Schema.String,
  path: Schema.String,
  retryAfterMillis: Schema.optional(Schema.Number)
}) {}

const decodeResponse = <S extends Schema.Constraint>(schema: S, input: unknown, method: string, path: string) =>
  Schema.decodeUnknownEffect(schema)(input).pipe(
    Effect.mapError(
      error =>
        new GitHubRequestError({
          message: error.message,
          status: 200,
          method,
          path
        })
    )
  );

export const PullRequestState = Schema.Literals(['OPEN', 'CLOSED', 'MERGED']);
export type PullRequestState = typeof PullRequestState.Type;

export const PullRequest = Schema.Struct({
  reviewDecision: Schema.NullOr(Schema.String),
  isDraft: Schema.Boolean,
  state: PullRequestState,
  title: Schema.optional(Schema.String),
  body: Schema.NullOr(Schema.String).pipe(Schema.optional),
  labels: Schema.Struct({ nodes: Schema.Array(Schema.Struct({ name: Schema.String })) }).pipe(
    Schema.NullOr,
    Schema.optional
  ),
  baseRefName: Schema.String,
  headRefOid: Schema.String,
  author: Schema.NullOr(Schema.Struct({ login: Schema.String })),
  headRepository: Schema.NullOr(Schema.Struct({ nameWithOwner: Schema.String })),
  baseRepository: Schema.NullOr(Schema.Struct({ nameWithOwner: Schema.String }))
});

const PullRequestQuery = Schema.Struct({
  repository: Schema.NullOr(Schema.Struct({ pullRequest: Schema.NullOr(PullRequest) }))
});

const pullQuery = `query($owner:String!,$name:String!,$number:Int!){
  repository(owner:$owner,name:$name){
    pullRequest(number:$number){
      reviewDecision isDraft state title body baseRefName headRefOid
      labels(first: 100) { nodes { name } }
      author { login }
      headRepository { nameWithOwner }
      baseRepository { nameWithOwner }
    }
  }
}`;

const header = (headers: RequestError['response'], name: string) => {
  const value = headers?.headers[name];
  return typeof value === 'string' ? value : undefined;
};

// Octokit and Vitest can load separate copies of these error classes, so use their stable fields.
const isRequestError = (cause: unknown): cause is RequestError =>
  isError(cause) &&
  cause.name === 'HttpError' &&
  'request' in cause &&
  'status' in cause &&
  typeof cause.status === 'number';

const isGraphqlResponseError = (cause: unknown): cause is GraphqlResponseError<unknown> =>
  isError(cause) && cause.name === 'GraphqlResponseError' && 'errors' in cause && Array.isArray(cause.errors);

/** GitHub primary limits use remaining=0; secondary limits send retry-after. */
const retryAfterMillis = (cause: unknown, nowMillis: number) => {
  if (!isRequestError(cause)) return undefined;
  const retryAfter = header(cause.response, 'retry-after');
  const remaining = header(cause.response, 'x-ratelimit-remaining');
  const reset = header(cause.response, 'x-ratelimit-reset');
  if (cause.status !== 429 && remaining !== '0' && isUndefined(retryAfter)) return undefined;
  const millis = isNotUndefined(retryAfter)
    ? Number(retryAfter) * 1000
    : isNotUndefined(reset)
      ? Math.max(0, Number(reset) * 1000 - nowMillis)
      : 1000;
  return Number.isFinite(millis) ? Math.min(millis, maxRateLimitWait) : 1000;
};

const toError = (method: string, path: string, cause: unknown, nowMillis: number) => {
  const wait = retryAfterMillis(cause, nowMillis);
  return new GitHubRequestError({
    message: Cause.prettyErrors(Cause.fail(cause))
      .map(error => error.message)
      .join('\n'),
    status: isRequestError(cause) ? cause.status : isGraphqlResponseError(cause) ? 200 : 0,
    method,
    path,
    ...(isUndefined(wait) ? {} : { retryAfterMillis: wait })
  });
};

const run = <A>(method: string, path: string, request: () => Promise<A>) => {
  const once: Effect.Effect<A, GitHubRequestError> = Effect.tryPromise(request).pipe(
    Effect.catch(cause =>
      Clock.currentTimeMillis.pipe(
        Effect.flatMap(nowMillis => Effect.fail(toError(method, path, cause.cause, nowMillis)))
      )
    )
  );
  return once.pipe(
    Effect.catchTag('GitHubRequestError', error =>
      isUndefined(error.retryAfterMillis)
        ? Effect.fail(error)
        : Effect.sleep(Duration.millis(error.retryAfterMillis)).pipe(Effect.andThen(once))
    )
  );
};

const makeGitHub = (token: Redacted.Redacted<string>) => {
  const octokit = new PaginatedOctokit({
    auth: Redacted.value(token),
    userAgent: 'salesforcedx-vscode',
    request: {
      timeout: requestTimeout,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28'
      }
    }
  });

  const request = Effect.fn('GitHub.request')(function* (route: string, parameters?: Record<string, unknown>) {
    const method = route.slice(0, route.indexOf(' '));
    return yield* run(method, route, () =>
      octokit.request(route, parameters ?? {}).then((response): unknown => response.data)
    );
  });

  const graphql = Effect.fn('GitHub.graphql')(function* (query: string, variables?: Record<string, unknown>) {
    return yield* run('POST', '/graphql', () => octokit.graphql(query, variables ?? {}));
  });

  const paginate = Effect.fn('GitHub.paginate')(function* <A>(route: string, parameters?: Record<string, unknown>) {
    return yield* run(route.slice(0, route.indexOf(' ')), route, () =>
      octokit.paginate<A>(route, { per_page: 100, ...parameters })
    );
  });

  const teamMembership = Effect.fn('GitHub.teamMembership')(function* (org: string, team: string, login: string) {
    return yield* run('GET', `/orgs/${org}/teams/${team}/memberships/${login}`, () =>
      octokit
        .request('GET /orgs/{org}/teams/{team_slug}/memberships/{username}', {
          org,
          team_slug: team,
          username: login
        })
        .then(response => response.data)
    ).pipe(
      Effect.map(membership => membership.state),
      Effect.catchTag('GitHubRequestError', error =>
        error.status === 404 ? Effect.succeed('none') : Effect.fail(error)
      )
    );
  });

  const pullFiles = Effect.fn('GitHub.pullFiles')(function* (owner: string, repo: string, pullNumber: number) {
    return yield* run('GET', `/repos/${owner}/${repo}/pulls/${pullNumber}/files`, () =>
      octokit.paginate('GET /repos/{owner}/{repo}/pulls/{pull_number}/files', {
        owner,
        repo,
        pull_number: pullNumber,
        per_page: 100
      })
    );
  });

  /** Read one comment page, preserving the issue actions' listComments behavior. */
  const issueComments = Effect.fn('GitHub.issueComments')(function* (owner: string, repo: string, issueNumber: number) {
    return yield* run('GET', `/repos/${owner}/${repo}/issues/${issueNumber}/comments`, () =>
      octokit
        .request('GET /repos/{owner}/{repo}/issues/{issue_number}/comments', {
          owner,
          repo,
          issue_number: issueNumber
        })
        .then(response => response.data)
    );
  });

  const createIssueComment = Effect.fn('GitHub.createIssueComment')(function* (
    owner: string,
    repo: string,
    issueNumber: number,
    body: string
  ) {
    return yield* run('POST', `/repos/${owner}/${repo}/issues/${issueNumber}/comments`, () =>
      octokit
        .request('POST /repos/{owner}/{repo}/issues/{issue_number}/comments', {
          owner,
          repo,
          issue_number: issueNumber,
          body
        })
        .then(response => response.data)
    );
  });

  const addIssueLabels = Effect.fn('GitHub.addIssueLabels')(function* (
    owner: string,
    repo: string,
    issueNumber: number,
    labels: readonly string[]
  ) {
    yield* run('POST', `/repos/${owner}/${repo}/issues/${issueNumber}/labels`, () =>
      octokit
        .request('POST /repos/{owner}/{repo}/issues/{issue_number}/labels', {
          owner,
          repo,
          issue_number: issueNumber,
          labels: [...labels]
        })
        .then(() => undefined)
    );
  });

  const removeIssueLabel = Effect.fn('GitHub.removeIssueLabel')(function* (
    owner: string,
    repo: string,
    issueNumber: number,
    label: string
  ) {
    yield* run('DELETE', `/repos/${owner}/${repo}/issues/${issueNumber}/labels/${label}`, () =>
      octokit
        .request('DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}', {
          owner,
          repo,
          issue_number: issueNumber,
          name: label
        })
        .then(() => undefined)
    );
  });

  const pullReviews = Effect.fn('GitHub.pullReviews')(function* (owner: string, repo: string, pullNumber: number) {
    return yield* run('GET', `/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`, () =>
      octokit.paginate('GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews', {
        owner,
        repo,
        pull_number: pullNumber,
        per_page: 100
      })
    );
  });

  const checkRuns = Effect.fn('GitHub.checkRuns')(function* (owner: string, repo: string, sha: string) {
    return yield* run('GET', `/repos/${owner}/${repo}/commits/${sha}/check-runs`, () =>
      octokit.paginate('GET /repos/{owner}/{repo}/commits/{ref}/check-runs', {
        owner,
        repo,
        ref: sha,
        per_page: 100
      })
    );
  });

  const workflowRunJobs = Effect.fn('GitHub.workflowRunJobs')(function* (
    repository: string,
    runId: string,
    filter: 'latest' | 'all' = 'latest'
  ) {
    const path = `/repos/${repository}/actions/runs/${runId}/jobs`;
    return yield* run('GET', path, () =>
      octokit.paginate<unknown>(`GET ${path}`, {
        filter,
        per_page: 100
      })
    ).pipe(Effect.flatMap(jobs => decodeResponse(Schema.Array(WorkflowRunJob), jobs, 'GET', path)));
  });

  const workflowRuns = Effect.fn('GitHub.workflowRuns')(function* (
    parameters: Endpoints['GET /repos/{owner}/{repo}/actions/runs']['parameters']
  ) {
    return yield* run('GET', `/repos/${parameters.owner}/${parameters.repo}/actions/runs`, () =>
      octokit
        .request('GET /repos/{owner}/{repo}/actions/runs', parameters)
        .then(response => response.data.workflow_runs)
    );
  });

  const workflowRun = Effect.fn('GitHub.workflowRun')(function* (
    parameters: Endpoints['GET /repos/{owner}/{repo}/actions/runs/{run_id}']['parameters']
  ) {
    return yield* run('GET', `/repos/${parameters.owner}/${parameters.repo}/actions/runs/${parameters.run_id}`, () =>
      octokit.request('GET /repos/{owner}/{repo}/actions/runs/{run_id}', parameters).then(response => response.data)
    );
  });

  const workflowRunArtifacts = Effect.fn('GitHub.workflowRunArtifacts')(function* (
    parameters: Endpoints['GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts']['parameters']
  ) {
    return yield* run(
      'GET',
      `/repos/${parameters.owner}/${parameters.repo}/actions/runs/${parameters.run_id}/artifacts`,
      () =>
        octokit.paginate('GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts', {
          per_page: 100,
          ...parameters
        })
    );
  });

  const listReleases = Effect.fn('GitHub.listReleases')(function* (owner: string, repo: string) {
    const path = `/repos/${owner}/${repo}/releases`;
    return yield* run('GET', path, () =>
      octokit.paginate('GET /repos/{owner}/{repo}/releases', { owner, repo, per_page: 100 })
    ).pipe(Effect.flatMap(releases => decodeResponse(Schema.Array(Release), releases, 'GET', path)));
  });

  const createRelease = Effect.fn('GitHub.createRelease')(function* (
    parameters: Endpoints['POST /repos/{owner}/{repo}/releases']['parameters']
  ) {
    const path = `/repos/${parameters.owner}/${parameters.repo}/releases`;
    return yield* run('POST', path, () =>
      octokit.request('POST /repos/{owner}/{repo}/releases', parameters).then(response => response.data)
    ).pipe(Effect.flatMap(release => decodeResponse(Release, release, 'POST', path)));
  });

  const combinedStatus = Effect.fn('GitHub.combinedStatus')(function* (owner: string, repo: string, sha: string) {
    return yield* run('GET', `/repos/${owner}/${repo}/commits/${sha}/status`, () =>
      octokit
        .request('GET /repos/{owner}/{repo}/commits/{ref}/status', { owner, repo, ref: sha, per_page: 100 })
        .then(response => response.data)
    );
  });

  /** Latest commit status, workflow run, and non-Actions check per identity on a head SHA. */
  const headChecks = Effect.fn('GitHub.headChecks')(function* (owner: string, repo: string, sha: string) {
    const [combined, workflows, runs] = yield* Effect.all(
      [
        combinedStatus(owner, repo, sha),
        paginate<Endpoints['GET /repos/{owner}/{repo}/actions/runs']['response']['data']['workflow_runs'][number]>(
          'GET /repos/{owner}/{repo}/actions/runs',
          { owner, repo, head_sha: sha }
        ),
        paginate<
          Endpoints['GET /repos/{owner}/{repo}/commits/{ref}/check-runs']['response']['data']['check_runs'][number]
        >('GET /repos/{owner}/{repo}/commits/{ref}/check-runs', { owner, repo, ref: sha, filter: 'all' })
      ],
      { concurrency: 'unbounded' }
    );
    return latestChecks([
      ...combined.statuses.map(status => ({
        key: `status:${status.context}`,
        id: status.id,
        state: status.state,
        conclusion: status.state
      })),
      ...workflows.map(workflow => ({
        key: `workflow:${workflow.path}`,
        id: workflow.id,
        status: workflow.status ?? undefined,
        conclusion: workflow.conclusion
      })),
      ...runs
        .filter(checkRun => checkRun.app?.slug !== 'github-actions')
        .map(checkRun => ({
          key: `check:${checkRun.app?.id ?? `missing-app-${checkRun.id}`}:${checkRun.name}`,
          id: checkRun.id,
          status: isNullish(checkRun.app?.id) ? 'pending' : checkRun.status,
          conclusion: checkRun.conclusion
        }))
    ]);
  });

  const createReview = Effect.fn('GitHub.createReview')(function* (
    owner: string,
    repo: string,
    pullNumber: number,
    headSha: string,
    event: Endpoints['POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews']['parameters']['event'],
    body: string
  ) {
    yield* run('POST', `/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`, () =>
      octokit
        .request('POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews', {
          owner,
          repo,
          pull_number: pullNumber,
          commit_id: headSha,
          event,
          body
        })
        .then(() => undefined)
    );
  });

  const dismissReview = Effect.fn('GitHub.dismissReview')(function* (
    owner: string,
    repo: string,
    pullNumber: number,
    reviewId: number,
    message: string
  ) {
    yield* run('PUT', `/repos/${owner}/${repo}/pulls/${pullNumber}/reviews/${reviewId}/dismissals`, () =>
      octokit
        .request('PUT /repos/{owner}/{repo}/pulls/{pull_number}/reviews/{review_id}/dismissals', {
          owner,
          repo,
          pull_number: pullNumber,
          review_id: reviewId,
          message,
          event: 'DISMISS'
        })
        .then(() => undefined)
    );
  });

  const pullsForCommit = Effect.fn('GitHub.pullsForCommit')(function* (owner: string, repo: string, sha: string) {
    return yield* run('GET', `/repos/${owner}/${repo}/commits/${sha}/pulls`, () =>
      octokit.paginate('GET /repos/{owner}/{repo}/commits/{commit_sha}/pulls', {
        owner,
        repo,
        commit_sha: sha,
        per_page: 100
      })
    );
  });

  const pullBody = Effect.fn('GitHub.pullBody')(function* (owner: string, repo: string, pullNumber: number) {
    return yield* run('GET', `/repos/${owner}/${repo}/pulls/${pullNumber}`, () =>
      octokit
        .request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
          owner,
          repo,
          pull_number: pullNumber
        })
        .then(response => response.data.body ?? '')
    );
  });

  const updatePullBody = Effect.fn('GitHub.updatePullBody')(function* (
    owner: string,
    repo: string,
    pullNumber: number,
    body: string
  ) {
    yield* run('PATCH', `/repos/${owner}/${repo}/pulls/${pullNumber}`, () =>
      octokit
        .request('PATCH /repos/{owner}/{repo}/pulls/{pull_number}', {
          owner,
          repo,
          pull_number: pullNumber,
          body
        })
        .then(() => undefined)
    );
  });

  const pullRequest = Effect.fn('GitHub.pullRequest')(function* (owner: string, repo: string, pullNumber: number) {
    const data = yield* run('POST', '/graphql', () =>
      octokit.graphql(pullQuery, { owner, name: repo, number: pullNumber })
    );
    const decoded = yield* decodeResponse(PullRequestQuery, data, 'POST', '/graphql');
    return decoded.repository?.pullRequest ?? undefined;
  });

  return {
    request,
    graphql,
    paginate,
    teamMembership,
    pullFiles,
    issueComments,
    createIssueComment,
    addIssueLabels,
    removeIssueLabel,
    pullReviews,
    checkRuns,
    workflowRunJobs,
    workflowRuns,
    workflowRun,
    workflowRunArtifacts,
    listReleases,
    createRelease,
    combinedStatus,
    headChecks,
    createReview,
    dismissReview,
    pullsForCommit,
    pullBody,
    updatePullBody,
    pullRequest
  };
};

export class GitHub extends Context.Service<GitHub, ReturnType<typeof makeGitHub>>()('GitHub') {}

export const GitHubLayer = Layer.effect(
  GitHub,
  Config.Redacted('IDEE_GH_TOKEN').pipe(
    Config.orElse(() => Config.Redacted('GITHUB_TOKEN')),
    Effect.map(makeGitHub),
    Effect.map(GitHub.of)
  )
);

/** Build the GitHub service using only the supplied token, never runner environment credentials. */
export const githubFromToken = Effect.fn('GitHub.fromToken')((token: string) =>
  Redacted.make(token).pipe(Effect.succeed, Effect.map(makeGitHub))
);
