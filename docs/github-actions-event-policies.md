# PR automation event policies

Retain `pull_request_target` for trusted push-time cleanup and post-merge labeling. GitHub's [December 2 enforcement](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/) requires explicit event allowances in affected public repositories.

| Workflow | Event | Behavior |
| --- | --- | --- |
| `aiAutoApprove.yml` | `pull_request_target: synchronize` | Delete the author's approval commands on a same-repository PR push. |
| `manual-test-plan-videos.yml` | `pull_request_target: synchronize` | Remove stale generated videos on a same-repository PR push. |
| `tagPendingRelease.yml` | `pull_request_target: closed`, merged only | Label linked issues/discussions with `pending release`. |

## Trust boundary

- No fork CI or fork secrets. Event conditions reject fork pushes and fork-origin completions; approval comments must be exact commands on PRs. Manual video dispatch runs only from the default branch.
- Approval uses a read-only `GITHUB_TOKEN` metadata step before checkout or `IDEE_GH_TOKEN`. It resolves the same event candidates as the approval script; each candidate's current head repository must match the base repository. The consumer filters individual PRs too, so one trusted association cannot authorize a fork association.
- Video resolution reuses the existing commit-association resolver with read-only `GITHUB_TOKEN`. It filters open, same-repository, current-SHA PRs individually. Only its resolved matrix reaches the custom-secret-bearing updater.
- Both workflows check out only the default branch, without persisted credentials. Fork metadata resolution may run trusted code, never fork code. Existing SHA/body rereads prevent stale approvals or overwriting regenerated plans; artifacts remain untrusted data, never executable code.
- Post-merge labeling uses only inline metadata handling and a write-capable workflow token. No checkout or custom secrets; merged fork contributions can still label linked references.

## Admin configuration (not applied by this PR)

In **Settings → Actions → Policies**, create the three **Active**, exact-path policies from [`.github/actions-event-policies.json`](../.github/actions-event-policies.json). Each includes all existing triggers. Do not use wildcard paths, change unrelated policies, or enable fork secrets.

Equivalent API: `POST /repos/forcedotcom/salesforcedx-vscode/actions/policies`, once per JSON entry, API version `2026-03-10`. Inspect existing and inherited policies first; repository allowances cannot override inherited restrictions. See [administration](https://docs.github.com/actions/how-tos/administer/control-workflow-execution) and [REST API](https://docs.github.com/rest/actions/policies).

After activation, verify effective allowances with `GET /repos/forcedotcom/salesforcedx-vscode/actions/policies?has_parents=true` (all pages) and **Policy insights**. Record policy IDs and run URLs. Verify actual comment deletion and stale-video removal on a same-repository push, fork rejection without custom secrets, merged issue/discussion labeling, and skipping unmerged closures. Local tests or historical green runs do not establish these effects. Operational verification remains outstanding.
