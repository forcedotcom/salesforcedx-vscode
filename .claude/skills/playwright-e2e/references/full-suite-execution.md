---
description: Running the complete E2E test suite locally
---

# Running Full E2E Test Suite

**Invoke when**: User asks to "run all E2E tests", "run the full test suite", or "run all playwright tests locally".

## Critical Rules

1. **Sequential execution ONLY** — Never run multiple packages or web/desktop in parallel. Each test command must complete before starting the next.
2. **Web-first** — For packages with both configs, always run web tests before desktop tests (avoids electron pop-ups on failure).
3. **Run from repo root** — Always use `pnpm --filter ./packages/<name> test:web` (not `cd packages/<name> && pnpm test:web`).
4. **Trust wireit** — Don't pre-build or set WIREIT_CACHE=none for full suite. Let wireit manage dependencies.
5. **Keep retries** — Use default 2 retries (handles flaky tests). Don't add `--retries 0` for full suite.

## Execution Order

Run packages in this exact order (dependency-based):

1. **@salesforce/playwright-vscode-ext** (base test library)
   - web → desktop
2. **salesforcedx-vscode-services**
   - web → desktop
3. **salesforcedx-vscode-metadata**
   - web → web:conflicts → desktop → desktop:conflicts
   - `web` runs `specs/` (parallel project); `web:conflicts` runs `specs-conflicts/tracking/` (sequential, requires tracking scratch org)
   - `desktop:conflicts` additionally requires non-tracking scratch org
4. **salesforcedx-vscode-apex-log**
   - web → desktop
5. **salesforcedx-vscode-apex-testing**
   - web → desktop (`test:web` / `test:desktop` = full suite)
   - CI (`.github/workflows/apexTestingE2E.yml`) matrices `lane: org-wide | class-scoped | ride-along`; each lane = wireit script + one scratch org. Do not pass `--ignore` / CLI filters.
     - `test:{web,desktop}:org-wide` — `NON_TRACKING_ORG_ALIAS` (`--no-track-source`): runApexTestsCommandPalette, testExplorer, clearApexTestResults, staleTestResultsRestoration
     - `test:{web,desktop}:class-scoped` — same non-tracking alias: runApexTestsCodeLens, apexTestSuite, runApexTestsFailAndFix, codeCoverageColorizer, inWorkspaceFilter, orgOnlyClassRetrieve
     - `test:{web,desktop}:ride-along` — `MINIMAL_ORG_ALIAS` for apexTestSuiteDelete; plus clearOnLogout, noOrgVisibility, noProjectVisibility
6. **salesforcedx-vscode-org-browser**
   - web → desktop
7. **salesforcedx-vscode-soql**
   - web → desktop
8. **salesforcedx-vscode-core**
   - **desktop only** (no web config)
9. **salesforcedx-vscode-apex-replay-debugger**
   - **desktop only** (no web config)

## Per-Package Execution Pattern

For each package:

1. **Check for web config**: `ls packages/<name>/playwright.config.web.ts`
2. **If web config exists**, run web tests:

   ```bash
   pnpm --filter ./packages/<name> test:web
   ```

   Wait for completion. If failure, invoke Failure Analysis Protocol (below).

3. **Check for desktop config**: `ls packages/<name>/playwright.config.desktop.ts`
4. **If desktop config exists**, run desktop tests:
   ```bash
   pnpm --filter ./packages/<name> test:desktop
   ```
   Wait for completion. If failure, invoke Failure Analysis Protocol (below).

**Check for `test:web:conflicts` script** in `package.json`. If present, run it after web:

```bash
pnpm --filter ./packages/<name> test:web:conflicts
```

This runs the `conflicts` project in `playwright.config.web.ts` scoped to `specs-conflicts/tracking/`. Sequential workers, requires tracking scratch org.

6. **Check for `test:desktop:conflicts` script** in `package.json`. If present, run it after desktop:

   ```bash
   pnpm --filter ./packages/<name> test:desktop:conflicts
   ```

   This runs a separate playwright project (`conflicts`) scoped to `specs-conflicts/`. Sequential workers, 120s timeout.

7. # **Move to next package** only after all phases complete successfully (or are skipped).
8. **Move to next package** only after both web and desktop complete successfully (or are skipped).

## Failure Analysis Protocol

When a test fails:

### Step 1: Check for Flakiness

- Run `git log --since="7 days ago" -- <test-file>.spec.ts` to see if test was modified recently
- Run `git log --since="7 days ago" -- <source-directory>` to see if tested code changed recently
- **If no recent changes**: Retry the specific failed test once:
  ```bash
  WIREIT_CACHE=none pnpm --filter <package> test:web -- --retries 0 test/playwright/specs/<failed-test>.spec.ts
  ```
  (WIREIT_CACHE=none is REQUIRED for individual test runs - see `references/iterating-playwright-tests.md`)

### Step 2: Gather Context

- Read test output/error from command execution
- Identify failed test file and line number
- Find test-results directory: `packages/<package-name>/test-results/`

### Step 3: Ask User

Ask user: "Test failed. Would you like me to analyze attached videos, traces, and spans?"

### Step 4: Analyze Artifacts (if user says yes)

**Attached videos**:

- Open the Playwright report, select the failed test + retry, and inspect its attached flow video from `packages/<package-name>/test-results/` or report data.
- For downloaded GHA videos and optional frame extraction, see `references/analyze-e2e.md` → "Inspect attached videos" / "Optional frame extraction".
- Automatic test/trace screenshots are not expected. Inspect intentional diagnostic/product screenshots only when present.

**Span files**:

- Location: `~/.sf/vscode-spans/`
- Find latest: `ls -lt ~/.sf/vscode-spans/`
- Web tests: `web-*.jsonl` files
- Desktop tests: `node-*.jsonl` files
- Format: JSONL (one JSON object per line)
- Parse and check for timing issues, errors, or unexpected spans

**Playwright reports**:

- **Web/desktop** (direct run): `packages/<pkg>/playwright-report/index.html`
- **Container** (via orchestrator): `packages/<pkg>/playwright-report/<phase>/index.html` (one report per workspace-shape phase: dx-project, no-project, no-folder, multi-package, no-org)
- Mention user can open in browser for interactive view

**Reference error patterns**:

- Check `references/iterating-playwright-tests.md` "Things to ignore" section
- Filter out expected errors (TS extension activation, disabled extensions notification)

### Step 5: Synthesize Analysis

- Identify what test was trying to do
- Compare expected vs actual from the attached video and failed assertions
- Check span timing for timeouts/performance issues
- Propose what might be wrong:
  - UI changed (locator needs update)
  - Timing issue (needs better wait)
  - Regression (feature broke)
  - Flaky test (intermittent failure)
  - Test assumption wrong

### Step 6: Present to User

- Show analysis with evidence (video timestamps/UI state, useful extracted frames, error messages, span data)
- Propose potential fixes or investigations
- **Ask how to proceed**:
  1. Fix the issue (but NEVER make code changes without explicit permission)
  2. Skip this package and continue with remaining packages
  3. Stop the entire test suite run

## Important Notes

- **Package name mappings**:
  - `playwright-vscode-ext` = `@salesforce/playwright-vscode-ext`
  - `org-browser` = `salesforcedx-vscode-org-browser`
- **Config detection**: Some packages only have desktop/container tests, no web (core, apex-replay-debugger) - skip web phase for these
- **Span files**: Auto-enabled locally (not in CI). No manual setup needed.
- **Individual test retry**: Always use `WIREIT_CACHE=none` when running specific test files (not full suite)
- **Never parallel**: Tests CANNOT run in parallel - causes conflicts and unreliable results
- **Failure = stop**: Don't continue to next package until current package failure is resolved or user chooses to skip

## Example Full Suite Run

```bash
# Package 1: playwright-vscode-ext
pnpm --filter ./packages/playwright-vscode-ext test:web
pnpm --filter ./packages/playwright-vscode-ext test:desktop

# Package 2: services
pnpm --filter ./packages/salesforcedx-vscode-services test:web
pnpm --filter ./packages/salesforcedx-vscode-services test:desktop

# Package 3: metadata (has web + desktop conflicts projects)
pnpm --filter ./packages/salesforcedx-vscode-metadata test:web
pnpm --filter ./packages/salesforcedx-vscode-metadata test:web:conflicts
pnpm --filter ./packages/salesforcedx-vscode-metadata test:desktop
pnpm --filter ./packages/salesforcedx-vscode-metadata test:desktop:conflicts

# ... continue through all 9 packages
```

Each command must complete and be analyzed before proceeding to the next.

## Container Specs (Code Builder)

After all web/desktop tests pass, optionally run **container** Playwright specs. Container tests validate extensions against the Code Builder container (desktop extension build in a Node host with language servers + CLI access).

**15 packages ship container specs** (apex, apex-debugger, apex-log, apex-oas, apex-replay-debugger, apex-testing, core, lightning, lwc, metadata, org, org-browser, services, soql, visualforce) — 110 specs, most now merged into their desktop/web twin via an `isContainer` branch rather than kept as a standalone `*.container.spec.ts` file (18 remain standalone, where no twin exists or a hard constraint rules out sharing a body). See `docs/codeBuilderContainerParity.md` for the per-package list + what's intentionally not ported.

**Run all at once (recommended):**
```bash
npm run test:container:local
```
From repo root. Discovers `test:container` and its phase-specific variants; applies `--only` and `--grep` before setup. Pulls the image and builds or downloads VSIXs once. Selected authenticated phases share one container, re-seeding at phase boundaries and restarting and verifying before suites run. No-org boots a fresh container without org auth, swaps the VSIXs again, and restarts and verifies independently. A no-org-only selection skips scratch-org setup.

**Flags** (pass after `--`):
- `--image-tag TAG` — CB image tag (default: `latest`)
- `--image REF` — Full image reference (e.g. Falcon ECR build); skips ghcr login, so `docker login` to that registry first
- `--run-id ID`, `--release-tag TAG` — VSIX source (mutually exclusive)
- `--only PKGS`, `--grep PATTERN` — comma-separated package list and Playwright title filter
- `--no-teardown`, `--keep-org`, `--debug` — see the [runner header](../../../../scripts/codeBuilderLocalE2E.mts)

**Run 1 package manually** (requires a running workbench seeded for that phase; substitute the phase's script when needed):
```bash
npm run test:container -w <package>
```

**Coverage ledger:** See `docs/codeBuilderContainerParity.md` for which packages have container specs + why others don't (not container-viable or covered elsewhere).

**Sequential only:** Container hosts 1 browser session, so all package suites must run sequentially (not parallel).

**Failure handling:** Suite failures do not stop later suites; setup failures stop the run. The summary still lists failed suites as `<pkg> [<phase>]` and points to `packages/<pkg>/playwright-report/<phase>/index.html`. `--grep` skips suites with zero matches and fails the run if none match.
