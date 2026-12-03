# PR automation event policies

## Decision

Retain `pull_request_target` for these three workflows, with exact-file event allowances. GitHub's [December 2 enforcement](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/) makes explicit admin configuration necessary in affected public repositories.

| Workflow | Required event | Required behavior |
| --- | --- | --- |
| `.github/workflows/aiAutoApprove.yml` | `pull_request_target: synchronize` | Delete the author's approval commands immediately on a same-repository PR push, using `IDEE_GH_TOKEN`. |
| `.github/workflows/manual-test-plan-videos.yml` | `pull_request_target: synchronize` | Remove stale generated videos immediately on a same-repository PR push, using `IDEE_GH_TOKEN`. |
| `.github/workflows/tagPendingRelease.yml` | `pull_request_target: closed`, merged only | Label linked issues/discussions after merging, using a write-capable `GITHUB_TOKEN`. No checkout or CI. |

We do not run CI on forks and do not enable fork secrets. Fork support is not a reason to retain `pull_request_target`. The cleanup jobs need write authorization; `IDEE_GH_TOKEN` is their existing authentication implementation, while their workflow `GITHUB_TOKEN` remains read-only. Same-repository `pull_request` workflows can receive custom secrets, but would also make PR-controlled workflow/code execution possible. Retain the trusted default-branch cleanup implementation rather than switching events without preserving that boundary. Check-completion events cannot replace push-time cleanup: checks can be missing, delayed, or cancelled. See GitHub's [event security guidance](https://docs.github.com/actions/reference/security/securely-using-pull_request_target).

## Trust boundary

- Approval/video entry points first call `same-repo-pr.yml`: a metadata-only job using read-only `GITHUB_TOKEN`, no checkout, dependencies, or custom secrets. It fetches each candidate PR's current head/base repository and fails closed for forks or missing/deleted head repositories. Completion events resolve commit associations, including empty event PR arrays; all candidates must be same-repository open PRs. Fork-origin `workflow_run` events are rejected before association lookup. Manual video dispatch must originate on the default branch and target a same-repository PR.
- The secret-bearing approval and video resolution jobs depend on that gate; video publication depends on successful resolution. Scripts recheck the fetched PR head repository before approval, cleanup, artifact reads or publication. Fork PR comments, pushes, check completions and manual video requests cannot enter these secret-bearing jobs. A metadata job may run for fork activity; it does not run CI or fork code.
- Approval and video jobs explicitly check out the base repository's default branch with `persist-credentials: false`. Installation, local actions, and compilation use that trusted checkout, never a PR head/merge ref or fork repository.
- The labeling workflow does not check out code. PR text reaches shell commands through environment variables, not expression interpolation into executable scripts.
- Post-merge labeling remains allowed even for a merged fork contribution: this is trusted inline metadata handling, not fork CI or exposure of custom secrets.
- Video artifacts are untrusted data. The updater reads archive entries/manifests and copies selected video bytes; it never runs artifact contents or PR code. Preserve the existing archive path validation and SHA checks.
- Keep existing least-privilege workflow token permissions. Do not enable write tokens/secrets for fork `pull_request` workflows or permit unsafe PR checkout.

## Required admin configuration

The JSON in [`.github/actions-event-policies.json`](../.github/actions-event-policies.json) contains three repository policy request bodies. **Git does not install these policies.**

In `forcedotcom/salesforcedx-vscode` **Settings → Actions → Policies**, create the three **Active** policies with their exact workflow paths and complete event lists from the JSON. Do not use an all-workflow wildcard or change unrelated policies. Each policy includes the workflow's other triggers so allowing `pull_request_target` does not accidentally block comments, check completion, or manual dispatch.

The equivalent REST operation is `POST /repos/forcedotcom/salesforcedx-vscode/actions/policies`, once per JSON array entry, with API version `2026-03-10`. Inspect existing policies before creating duplicates. Review inherited restrictions too: a repository allowance cannot cancel an applicable organization/enterprise restriction. See [policy administration](https://docs.github.com/actions/how-tos/administer/control-workflow-execution) and the [policy API](https://docs.github.com/rest/actions/policies).

## Verification required before completion

1. Read `GET /repos/forcedotcom/salesforcedx-vscode/actions/policies?has_parents=true`; inspect all pages. Confirm active, matching workflow-scoped event allowances and applicable inherited rules. Record policy IDs, paths, allowed events, and enforcement modes. **Evaluate** is not enforcement.
2. In **Settings → Actions → Policy insights**, confirm the three workflow paths are not blocked by event/actor policies for the tested events. Empty policy API results or earlier green runs do not establish the effective default-policy outcome.
3. On a same-repository PR with an author's standalone `/ai-auto approve` comment and an old-SHA generated video block, push a new commit. Confirm both `synchronize` runs execute trusted default-branch code. Verify only the author's exact approval commands disappear, no new approval is submitted by cleanup, and only the stale video section disappears. Preserve the checklist, human text, and current-SHA videos. Separately verify fork pushes, approval comments, completions and manual video requests skip the secret-bearing jobs; no fork CI should be enabled for this check.
4. Merge a PR whose **What issues does this PR fix or reference?** section links an issue and discussion. Confirm the closed-event run adds `pending release` to both. Close a PR without merging and confirm the labeling job skips. A successful run with no linked references does not verify labeling.
5. Record run URLs and observed mutations after policy activation. Do not mark the work item complete until policy insights and these effects have been verified.

Local regression checks:

```sh
pnpm exec vitest run --config vitest.config.mts scripts/actionsEventPolicies.test.mts
node --test test/ai-auto-approve.test.mjs
node --test scripts/manualTestPlan/test/unit/manualTestPlanVideos.test.mts
pnpm check:actions
```

## Observed on 2026-12-02

Authenticated repository API reads confirmed public visibility, default branch `develop`, and admin access. With `has_parents=true` and API version `2026-03-10`, the policies endpoint returned `{"total_count":0,"policies":[]}`. No explicit allowance was verified; no remote configuration was changed.

Recent `pull_request_target` runs and their jobs were inspected:

| Workflow | Run | Observation |
| --- | --- | --- |
| AI Auto Approve | [46892489437](https://github.com/forcedotcom/salesforcedx-vscode/actions/runs/46892489437) | Successful; logs check out `develop`. No deletion log, so actual comment removal is not established. |
| Manual Test Plan Videos | [46892489385](https://github.com/forcedotcom/salesforcedx-vscode/actions/runs/46892489385) | Successful; PR #8559 matrix uses `clear=true`, logs check out `develop`. No before/after body evidence, so actual stale-video removal is not established. |
| Pending release labeling | [46820070971](https://github.com/forcedotcom/salesforcedx-vscode/actions/runs/46820070971) | Successful; parser found no references and issue labeling skipped. Does not establish actual issue/discussion labeling. |

Historical issue labeling was verified in [run 45442094992](https://github.com/forcedotcom/salesforcedx-vscode/actions/runs/45442094992): after PR #8653 merged on November 24, its log reports `Unresolved short refs: 8590` and `Labeled issue #8590`. This predates enforcement and does not verify discussion labeling or post-policy execution.

Historical local checks covered the original policy documentation, not the later no-fork guards. Current guard verification belongs in the PR's verification section; these observations are not current test results.

**Operational verification incomplete:** active allowances, Policy insights, and real cleanup/labeling effects still require the admin checks above. Local tests and historical run success are not substitutes.
