---
description: Monitor running E2E Playwright tests, download artifacts on failure, provide analysis tools
review: never
---

# Analyze E2E Tests

Monitor running e2e playwright tests for current branch, download artifacts on failure, provide analysis tools.

## Prerequisites

- `gh` CLI installed and authenticated (`gh auth status` succeeds)
- Git repo with branch checked out

## Workflow

**Delegate to** `../../../agents/playwright-e2e-monitor.md` subagent. If user provides a run URL (`.../actions/runs/12345`), include run-id `12345` in the subagent prompt.

1. **Offer Analysis** (if artifacts downloaded)
   - Search HTML reports: `playwright-report/index.html` or `**/playwright-report/index.html`
   - Search test results: `test-results/` directory
   - Search span traces: `test-results/spans/*.jsonl`
   - Inspect the failed test's attached flow video (see below); automatic test/trace screenshots are not expected
   - Reference: `.claude/skills/playwright-e2e/references/coding-playwright-tests.md`, `.claude/skills/playwright-e2e/references/iterating-playwright-tests.md`
   - Offer: open HTML report, show test results, open workflow (`gh run view <run-id> --web`)

Organized by branch and run ID.

## GitHub CLI Commands

- `gh run list -b <branch> --limit 50 --json databaseId,status,conclusion,workflowName,createdAt,headBranch` - List runs
- `gh run watch <run-id>` - Monitor until completion
- `gh run download <run-id> -D <directory>` - Download artifacts
- `gh run view <run-id> --web` - Open in browser; run summary page also renders annotations
- `gh run view <run-id> --log-failed` - Failing-step logs, including sequential retry failures
- `gh run view <run-id> --log` - Full log, including the initial run when its failure was retried

## Annotations first (before downloading)

The `playwright-e2e` action sets up dependencies and requested scratch orgs before `Run E2E tests`. Only that run emits Playwright annotations (message + file + line). Read those first, but use the job conclusion to tell whether a sequential retry recovered the failure.

For retries, read `Retry failed tests (sequential)` logs and the final artifacts; use `*-first-attempt` artifacts for the initial failure. For setup failures without Playwright annotations, read the failed setup step's log.

Keep the configured reporters instead of passing `--reporter=`. The CLI flag replaces the reporter list; without `line`, Playwright can inject `dot`, whose progress marks can prevent GitHub from parsing the initial run's annotations.

Annotations only, all failed checks of a commit (paginate — PR head commits routinely have >30 check runs, so an unpaginated call silently misses the failing one):

```bash
gh api --paginate -X GET repos/forcedotcom/salesforcedx-vscode/commits/$(git rev-parse HEAD)/check-runs -f per_page=100 \
  --jq '.check_runs[] | select(.conclusion=="failure") | .id' |
  xargs -I{} gh api --paginate repos/forcedotcom/salesforcedx-vscode/check-runs/{}/annotations \
    --jq '.[] | "\(.path):\(.start_line) \(.annotation_level): \(.message)"'
```

E2E artifacts expire 14 days after the run (see `retention-days` in the workflows) — nothing to download from older runs.

## Artifact location (mandatory)

**Always use `.e2e-artifacts/` as the root** — gitignored. Never use a variant name (e.g. `.e2e-artifacts-win/`).

Structure (matches playwright-e2e-monitor agent):
```
.e2e-artifacts/<branch-name>/<run-id>-<workflow-name>/
  playwright-report/
  playwright-test-results-soql-desktop-windows-latest/   ← platform encoded in artifact name
  playwright-test-results-soql-desktop-macos-latest/
  playwright-test-results-soql-web/
```

Download command:
```bash
gh run download <run-id> -D .e2e-artifacts/<branch-name>/<run-id>-<workflow-name>
```

Platform artifacts are distinguished by name suffix (`windows-latest`, `macos-latest`, `web`) — no extra platform subdirectory needed. Apex Testing E2E also suffixes the lane (`org-wide` | `class-scoped` | `ride-along`).

## Span files from CI artifacts

- Location: `.e2e-artifacts/<branch>/<run>/playwright-test-results-*/spans/*.jsonl`
- Format: JSONL (one span per line, parse with `JSON.parse`)
- Fields: `name`, `traceId`, `spanId`, `parentSpanId`, `durationMs`, `status`, `startTime`, `attributes`

Quick inspect:

```bash
ls -lt .e2e-artifacts/*/*/playwright-test-results-*/spans/*.jsonl
```

Read spans compact JSON:

```bash
for f in .e2e-artifacts/*/*/playwright-test-results-*/spans/*.jsonl; do
  echo "### $f"
  jq -c '.' "$f"
done
```

## Run ID

- From `gh run list`: run ID = `databaseId` of selected run
- From URL: `.../actions/runs/<run-id>` or `.../actions/runs/<run-id>/job/...`

## Workflow Detection

Filter `workflowName` containing "(Playwright)". Examples: Metadata E2E, Services E2E, OrgBrowser E2E, LWC E2E.

## Inspect attached videos

- Open the downloaded GHA Playwright HTML report, select the failed test + retry, and inspect its attached flow video (`video/webm`). Match the platform/lane to the downloaded artifact.
- Use the report attachment to identify the exact `.webm` under `playwright-report/` or `playwright-test-results-*/`; filename or file size alone does not identify a test.
- Compare the recorded actions and UI state with the failed assertion and job log. Flow recordings exclude fixture setup and teardown; timestamps are relative to recording start. A setup failure can occur before any flow video exists.
- If a test is absent from the final report/results artifact even though its log shows it ran, inspect the job log for retries (`--last-failed`). The retry invocation can replace Playwright's report and `test-results` directory with only the retried tests, omitting videos from tests that passed in the first invocation. Check earlier runs and earlier commits of the same PR; do not assume the latest commit has the newest available recording.
- Automatic test/trace screenshots are not expected. Inspect explicit diagnostic/product screenshots only when present; their APIs remain supported.

## Optional frame extraction

Inspect the attached video first. Extract frames only when useful to examine a specific moment or transition; these are analysis images, not test-produced screenshots.

- **Prereq:** `brew install ffmpeg` if missing
- **Cmd** (e.g. 1:29–1:36 → -ss 89 -to 96):

```bash
mkdir -p .e2e-artifacts/<branch>/<run>/frames
ffmpeg -i "<exact-downloaded-video-path>.webm" -ss 89 -to 96 -vf "fps=6" -q:v 2 .e2e-artifacts/<branch>/<run>/frames/frame_%04d.png
```

- `fps=6` ≈ 6 frames/sec; output `frame_0001.png`+
