# @salesforce/octokit-effect

Typed GitHub REST/GraphQL service for Node.js and Effect 4. Initial package version: **0.1.0**; requires Node **>=24.18.0**, ESM, and Effect **^4.1.4** (peer dependency). The source directory retains its historical `effect-octokit` name; imports use `@salesforce/octokit-effect`.

```sh
npm install @salesforce/octokit-effect effect@^4.1.4
```

## API and authentication

```ts
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { GitHub, githubFromToken } from '@salesforce/octokit-effect';

const readPull = Effect.gen(function* () {
  return yield* (yield* GitHub).pullRequest('forcedotcom', 'salesforcedx-vscode', 8560);
});

// Obtain token from your secret provider; never commit it.
export const readWithToken = (token: string) => readPull.pipe(
  Effect.provide(Layer.effect(GitHub, githubFromToken(token)))
);
```

`GitHubLayer` instead reads redacted `IDEE_GH_TOKEN`, falling back to `GITHUB_TOKEN`. `githubFromToken` uses only the supplied token. Neither API logs tokens.

Root exports are the public API; compiled declarations describe complete signatures:

- `GitHub`, `GitHubLayer`, `githubFromToken`, `GitHubRequestError`.
- Service operations: `request`, `graphql`, `paginate`, `teamMembership`, `pullFiles`, `issueComments`, `createIssueComment`, `addIssueLabels`, `removeIssueLabel`, `pullReviews`, `checkRuns`, `workflowRunJobs`, `workflowRuns`, `workflowRun`, `workflowRunArtifacts`, `listReleases`, `createRelease`, `combinedStatus`, `headChecks`, `createReview`, `dismissReview`, `pullsForCommit`, `pullBody`, `updatePullBody`, `pullRequest`.
- Schemas/types: `WorkflowRunJob`, `WorkflowRun`, `WorkflowArtifact`, `Release`, `PullRequest`, `PullRequestState`; types `PullReview`, `CommitStatus`, `CheckRun`, `PullFile`, `CheckEvent`, `CompletedChecksEvent`, `SynchronizeEvent`.
- Check helpers: `hasFailedGitHubCheck`, `allGitHubChecksSuccessful`, `findApprovedReviewOnHead`, `withoutWorkflowRun`.
- Actions config/event readers: `actionsEnvironment`, `readCheckEvent`, `readCompletedChecksEvent`, `readIssueCommentEvent`, `readPullRequestEvent`, `readSynchronizeEvent`, `readWorkflowDispatchEvent`. Event readers require Effect `FileSystem`; provide the Node filesystem layer. `actionsEnvironment` validates runner configuration and reads `GITHUB_ARTIFACTS`, `GITHUB_ARTIFACTS_LIST`, and `RUNNER_ENVIRONMENT` as optional values.

Requests time out after 30 seconds. Rate-limit errors retry once, waiting at most 60 seconds. Failures use `GitHubRequestError` with `status`, `method`, `path`, and optional `retryAfterMillis`; schema decoding failures use status 200. Generic REST/GraphQL results are unknown: decode them with caller-owned schemas. Pagination's generic type is caller-supplied, not runtime validation.

`listReleases(owner, repo)` follows GitHub pagination. `createRelease(parameters)` accepts GitHub's create-release parameters. Both decode release data to `tag_name`, `draft`, and `prerelease`.

### Retry / approval permissions

Use a GitHub App installation token or fine-grained PAT with only the permissions needed:

- Read workflow runs/jobs/artifacts: **Actions: read**. Retry failed jobs: **Actions: write**.
- Read PRs/reviews/files: **Pull requests: read**. Create/dismiss reviews or update PR bodies: **Pull requests: write**.
- Read checks/statuses: **Checks: read**, **Commit statuses: read**; repository metadata access as required.
- Comment/label operations: **Issues: write** (or matching pull-request permission for PR comments). Team membership reads require organization **Members: read**.

```ts
// Inside an Effect after yielding GitHub:
yield* github.request('POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs', {
  owner, repo, run_id: runId
});
yield* github.createReview(owner, repo, pullNumber, headSha, 'APPROVE', 'Requested by author');
```

These are primitives, not authorization policy. Callers must validate event origin, author intent, repository, and current head before writing. A token cannot approve its own PR; fork-triggered workflow tokens may lack write permissions.

## Verification and releases

From repository root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @salesforce/octokit-effect test
pnpm --filter @salesforce/octokit-effect test:packed
```

`test:packed` installs the actual tarball in an external temporary project, typechecks with `skipLibCheck: false`, and runs retry/approval against mocked HTTP. It publishes nothing.

Publication follows the other independent libraries in this monorepo. Changes under `packages/effect-octokit/**` on `develop` trigger `.github/workflows/publishOctokitEffect.yml`: conventional commits determine the version bump, then automation updates the package version and changelog, creates an `octokit-effect-v<version>` tag and GitHub release, and calls `salesforcecli/github-workflows/.github/workflows/npmPublish.yml@main` to build the repository and publish this package through npm trusted publishing. Empty release changes are skipped. `verifyOctokitEffect.yml` separately runs package tests, packed-consumer checks, lint and Effect diagnostics on PRs.

For a manual release, dispatch **Publish octokit-effect to npm** on `develop`. Leave `tag` empty to generate a release with `releaseType` (patch/minor/major), or supply an existing release tag to publish that checkout without generating another release. The optional `prerelease` input uses the shared publisher's prerelease behavior rather than updating the latest dist-tag. Release generation uses the existing `IDEE_GH_TOKEN` repository secret; npm publication uses OIDC, not an npm token. Repository rules for `octokit-effect-v*` must permit the release bot to create tags.

### One-time manual npm setup (maintainer only)

Do not run these steps until publication is approved and PR8560 has merged. The package must exist before its settings can hold a trusted publisher. A maintainer with `@salesforce` publishing access bootstraps the reviewed initial version using interactive authentication:

```sh
pnpm --filter @salesforce/octokit-effect compile
pnpm --filter @salesforce/octokit-effect test:packed
npm login
npm publish ./packages/effect-octokit --access public
```

Then open `@salesforce/octokit-effect` → **Settings → Trusted publishing**, add GitHub Actions with these exact case-sensitive values:

- Organization/user: **forcedotcom**
- Repository: **salesforcedx-vscode**
- Workflow filename: **publishOctokitEffect.yml** (filename only)
- Environment name: **leave unset**; this workflow defines none. If an environment is later added, both values must match exactly.

After bootstrap, let the next conventional-commit change on develop generate a new version, or dispatch the workflow with an empty tag and the desired releaseType; the bootstrap version cannot be reused. After OIDC succeeds, select **Require two-factor authentication and disallow tokens** under Publishing access.

The shared publisher uses GitHub-hosted runners, `contents: read`, `id-token: write`, Node 24.20.0, and installs npm@latest for OIDC support. The calling workflow passes `packagePath: ./packages/effect-octokit`, pnpm with the repository-pinned version, and `trustedPublishing: true`. Keep `repository.url` exactly `https://github.com/forcedotcom/salesforcedx-vscode`. OIDC creates provenance automatically; no npm token is needed. See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) for supported runtimes and exact identity matching.
