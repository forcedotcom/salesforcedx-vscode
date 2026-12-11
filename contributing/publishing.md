# Publishing

> For an automated, agent-assisted walkthrough of these steps, see [.claude/skills/release/SKILL.md](../.claude/skills/release/SKILL.md).
> For the weekly release-manager schedule, QA artifact selection, and recovery
> of failed prerequisites, see [Release Testing Guide](../docs/release-testing-guide.md).
> For stable/prerelease hotfixes and replacement candidates, use its canonical
> [hotfix runbook](../docs/release-testing-guide.md#patch-release-workflow).

This is a guide for publishing to the Visual Studio Code Marketplace and the Open VSX Registry. Most contributors will not need to worry about publishing. However, it might be worthwhile familiarizing yourself with the steps in case you need to share the extensions through the .vsix files.

# Goal

Bundle extensions under `/packages` as .vsix files, push to [VS Code Marketplace](https://marketplace.visualstudio.com/vscode) and [Open VSX Registry](https://open-vsx.org/).

References:
- [Publishing VS Code Extensions][publish_vscode_ext]
- [Managing Extensions](https://code.visualstudio.com/docs/editor/extension-gallery)
- [Publishing Extensions on Open VSX Registry](https://github.com/eclipse/openvsx/wiki/Publishing-Extensions)

# Prerequisites

1. Publisher is a part of the GitHub team 'IDE Experience'.

# Steps

## Build Release from Prerelease

Workflow [`build-github-release.yml`](https://github.com/forcedotcom/salesforcedx-vscode/actions/workflows/build-github-release.yml) builds release VSIXs from promoted prerelease tags. Runs automatically via `promote-to-prerelease.yml`'s `trigger-stable-build` job (pinned to exact nightly just promoted); also supports manual dispatch for hotfixes or re-runs.

Inputs:
- `startFromRef`: exact tag/branch/SHA; overrides `prereleaseTag` and skips nightly-tag validation. Stable mode versions on its isolated build branch. For an emergency prerelease, the workflow does not update package versions: run `node scripts/updateReleaseVersions.mts <version>` on the hotfix source, commit the package and lockfile changes, then provide that commit and the same explicit `releaseVersion`.
- `prereleaseTag`: nightly tag published as a prerelease (e.g., `v67.11.1-nightly.develop.20260812`); the promotion workflow supplies it for automatic builds. If omitted during manual dispatch, auto-detection walks `marketplace-prerelease-*` tracking tags newest-first and selects the first version with a matching nightly tag.
- `releaseVersion`: release version (e.g., `67.12.0`); auto-calculated per mode if empty
- `emergencyPrerelease`: `true` → emergency-hotfix build path; auto-calculates patch from max(Marketplace, Open VSX) if `releaseVersion` empty

Uses scripts:
- [`scripts/calculateReleaseVersion.mts`](../scripts/calculateReleaseVersion.mts) — extract prerelease version, bump minor
- [`scripts/calculatePrereleaseHotfixVersion.mts`](../scripts/calculatePrereleaseHotfixVersion.mts) — query Marketplace/Open VSX, bump patch on max version
- [`scripts/updateReleaseVersions.mts`](../scripts/updateReleaseVersions.mts) — update publishable packages' `package.json` + `pnpm-lock.yaml`

**Source selection:** `prereleaseTag` accepts nightly-formatted tags only. A tracking tag for a promoted hotfix may have no matching nightly, so auto-detection skips it and may select an older source. Use `startFromRef` for patched non-nightly sources. That path skips normal nightly changelog relabeling; prepare the original release changes plus the fix before building a successor stable candidate.

**Versioning:** stable mode runs the version updater on an isolated build branch. Emergency prerelease mode does **not** update package versions; use the explicit `releaseVersion` after preparing the hotfix source as described above.

Output: GitHub pre-release with VSIX artifacts + SHA256 checksums; this workflow does not publish to registries. QA the exact artifacts, then follow the channel-specific [publishing runbook](../docs/release-testing-guide.md#publishing-to-marketplace). Existing tags/assets remain unchanged; use a new unused version for corrections, even if the candidate was never published.

## Nightly Builds & Pre-release Promotion

### Nightly Builds

Automated nightly VS Code extension builds via `salesforcecli/github-workflows` shared CI.

**Automatic:** Daily 4 AM UTC builds GitHub prereleases/assets, not marketplace
publications (`nightly: true`). New extensions auto-included via dynamic discovery;
`promote-to-prerelease.yml` publishes the selected build to both registries.

**Manual trigger:**
```bash
# Build all (dynamically discovered)
gh workflow run nightly.yml

# Build specific extensions only
gh workflow run nightly.yml -f extensions="salesforcedx-vscode-apex,salesforcedx-vscode-core"

# Dry-run
gh workflow run nightly.yml -f dry-run=true
```

**Extension discovery:** Nightly builds use [`scripts/listVscodeExtensions.mts`](../scripts/listVscodeExtensions.mts) — scans `packages/` for VS Code extensions:
- Filters: `engines.vscode`, `publisher`, `categories`; name starts `salesforcedx-vscode` (includes main bundle)
- Returns comma-separated list (sorted)
- Auto-included without workflow changes

Published releases extract extension names from VSIX filenames in release assets via `gh release view` + `sed`. Supports stable (`-1.2.3.vsix`) and prerelease (`-1.2.3-beta.vsix`, `-1.2.3-nightly.1.vsix`) formats.

**Architecture:** `nightly.yml` delegates to shared reusable workflow:
- **Workflow**: `salesforcecli/github-workflows/.github/workflows/vscode-publish-extensions.yml@main`
- **Git Identity**: `get-git-identity` job queries `getGithubUserInfo` action; provides username/email to publish job
- **Scripts**: Downloaded at runtime (not stored locally)
- **Actions**: check-ci-status, calculate-artifact-name, publish-vsix

**Required secrets** (repo settings):
- `IDEE_GH_TOKEN` — GitHub token for version bumps/releases

Nightly builds never publish to either registry (`nightly: true` always skips marketplace publishing), so no registry credentials are needed here. Stable/prerelease publishing (`publishVSCode.yml`, `publishOpenVSXTrusted.yml`) uses OIDC trusted publishing instead of a stored PAT — see [Pushing .vsix to Visual Studio Marketplace](#pushing-vsix-to-visual-studio-marketplace) and [Manual Publish in Open VSX Registry](#manual-publish-in-open-vsx-registry) below for the manual/break-glass PAT flow.

**Environment variables:**
- `VSCE_PRE_RELEASE=true` — Set by wireit in legacy extension packaging to pass `--pre-release` flag to vsce
  - Used by: salesforcedx-vscode-core, lwc, lightning, apex-debugger, apex-oas
  - Script: `scripts/vsceBundledExtension.mts`

**Package scripts:**
- `package:packages` — Stable packaging (calls `vscode:package`)
- `package:packages:prerelease` — Prerelease packaging (calls `vscode:package:prerelease`)
  - Modern extensions: adds `--pre-release` flag to vsce
  - Legacy extensions: sets `VSCE_PRE_RELEASE=true` env var

### Pre-release Promotion

Emergency hotfix promotion requires `releaseTag=<exact-hotfix-tag>` and
`isHotfix=true`; its compile/test gate tests that source commit and promotion
publishes to **both** registries. The generated changelog covers the delta from
the previous tracking tag, often only the hotfix, not the full original release.
Keep emergency VSIXs prerelease; stable publication requires a separate
stable-packaged build. See [Emergency Pre-release Workflow](../docs/release-testing-guide.md#emergency-pre-release-workflow).

**Pre-release promotion:** `promote-to-prerelease.yml` (Wednesdays 8 AM UTC) runs a multi-stage pipeline: (1) find-nightly selects the most recent nightly; (2) gate-check verifies its build/release success, or tests the exact hotfix commit when `isHotfix=true`; (3) compute-changelog-range finds the baseline commit (newest `marketplace-prerelease-*` or latest stable `v*` tag); (4) changelog-body creates a polished customer-facing changelog; (5) changelog writes it to `packages/salesforcedx-vscode/CHANGELOG.md` and root `CHANGELOG.md`; (6) promote creates a marketplace-prerelease tracking tag and publishes to both registries; (7) `trigger-stable-build` dispatches `build-github-release.yml` with `prereleaseTag` pinned to the nightly just promoted; (8) mark-release-published adds the ` - published` suffix to the nightly release title. This preserves the exact tested commit for the stable candidate and leaves a rollback window before general release.

**Release build:** `build-github-release.yml` no longer has independent cron; runs only via trigger-stable-build dispatch (above) or manual dispatch (hotfixes, re-runs). See [Build Release from Prerelease](#build-release-from-prerelease) for details.

**Artifact retention:** 30 days (vs. 5 for PR builds) supports promotion workflow stability checks.

**Implementation details:** See [github-workflows](https://github.com/salesforcecli/github-workflows) and [apex-language-support scripts](https://github.com/forcedotcom/apex-language-support/tree/main/.github/scripts). This repo is a **consumer** of shared infrastructure — calls reusable workflow, scripts maintained externally.

## Publishing to Marketplace

### Standard Path: Promoted Prerelease → Release

Normal weekly releases only. For a stable hotfix, follow the
[stable-hotfix runbook](../docs/release-testing-guide.md#publish-a-stable-hotfix):
after QA, mark the GitHub release stable, leave automatic release-event runs
unapproved because they skip the hotfix test gate, then dispatch **both**
publishers from `develop` with `isHotfix=true`. Cancel automatic runs only after
confirming the explicit runs exist; approve only the explicit runs after both
test gates pass. Human environment approval is not a substitute for tests. Each
stable registry is independent; neither publisher triggers the other.

1. A promoted nightly tag exists (see [Pre-release promotion](#nightly-builds--pre-release-promotion)).
2. The `trigger-stable-build` job automatically builds a stable candidate from that exact nightly.
3. Download and test the VSIX files from the GitHub pre-release.
4. Promote the release from pre-release to full release: `gh release edit v67.12.0 --prerelease=false --title "Release 67.12.0 - Tested & Approved" --latest`. This marks the release stable and triggers both [`publishVSCode.yml`](https://github.com/forcedotcom/salesforcedx-vscode/actions/workflows/publishVSCode.yml) and [`publishOpenVSXTrusted.yml`](https://github.com/forcedotcom/salesforcedx-vscode/actions/workflows/publishOpenVSXTrusted.yml) via the `release: types: [released]` event. The title and `--latest` are cosmetic; the stable flag triggers publication.
5. Use the automatically created runs. For missing or failed runs, dispatch the corresponding publisher manually with the version. Dispatching one does **not** trigger the other; use the hotfix procedure above for stable hotfixes.
6. Approve marketplace publish gates.
7. Marketplace updates (usually within minutes).

### Web Console Release

After extensions are published to the MS Marketplace, Web Console needs a new release so customers get the updated extensions. There are two paths:

**Automatic (default):** The `publishVSCode.yml` workflow extracts published extensions from release assets, then dispatches to `code-builder-web` via `repository_dispatch`. That workflow polls the marketplace until extensions are available at the new version, then triggers a Web Console release with auto-promote to production. No manual steps needed.

To disable the automatic trigger, set repo variable `CBW_TRIGGER_ENABLED=false` (Settings → Secrets and variables → Actions → Variables). Default (unset) enables the trigger.

**Manual (when auto-promote is broken or disabled):** If the automatic flow fails or is disabled, you need to manually release and promote Web Console after confirming extensions are live in the marketplace:

1. Go to the [release.yml](https://github.com/forcedotcom/code-builder-web/actions/workflows/release.yml) workflow in `code-builder-web`
2. Click **Run workflow** from the `main` branch
3. Set **release-type** to `patch` (or `minor` if the extension version bumped minor)
4. Set **auto-promote** to `prd`
5. Run the workflow — this builds, creates a new version, and dispatches `promote.yml` to sync to `/latest/` in production

If you need to promote without a new release (e.g., re-promoting an existing version), use the [promote.yml](https://github.com/forcedotcom/code-builder-web/actions/workflows/promote.yml) workflow directly and select the version to promote to `prd`.

Full details on the CBW release lifecycle, CDN caching, and rollback procedures are in [code-builder-web/docs/application-lifecycle.md](https://github.com/forcedotcom/code-builder-web/blob/main/docs/application-lifecycle.md).

## Closing Shipped GitHub Issues

After successful publish to MS Marketplace, the `closePendingReleaseIssues.yml` workflow automatically closes issues and discussions referenced in root `CHANGELOG.md`. It parses the stable-release section (folded there by `publishVSCode.yml`), extracts issue and discussion numbers, posts a comment with the release version, and closes any still-open items (leaving already-closed ones with the comment only). Trigger manually via **Close Pending Release Issues** workflow if needed.

After a release, run the [`/shipped-issues`](../.claude/skills/shipped-issues/SKILL.md) Claude skill to close open GitHub issues whose linked GUS work items are closed and whose issue numbers appear in the published `CHANGELOG.md`.

## Troubleshooting

- 401 errors on the automated `publishVSCode.yml`/`publishOpenVSXTrusted.yml` runs? These publish via OIDC trusted publishing, not a stored PAT — check that the repo's trusted-publisher registration on the [VS Code Marketplace](https://marketplace.visualstudio.com/manage) / [Open VSX](https://open-vsx.org/) side still points at the correct workflow filename.
- 401 errors on a *manual* publish using the break-glass PAT flow below? Update the VSCE PAT. https://salesforce.quip.com/E8GWA5TuI8jp

## Post-Publishing the .vsix

1. Update the Salesforce Extension Pack to the version you just published. Either go to the Extensions tab, select Salesforce Extension pack, and update... or go to https://marketplace.visualstudio.com/items?itemName=salesforce.salesforcedx-vscode, download the version you published, and install. The publish may take a few minutes to register in the marketplace.
2. Restart Visual Studio Code
3. Test & validate the application - verify all the extensions are running, and run a command or two.
4. Once validated, post an announcement in #platform-dev-tools

---

# Manual Publish

The steps used to publish to the VS Code Marketplace can be found in the associated GitHub Actions.

## Generating a Major Release

The versioning we follow is intentionally mapped with Salesforce Core. When a major version bump occurs, such as 67.x -> 68.0, we release a major version update as well.

### Major Version Bump Process

Major bumps are aligned with Salesforce Core major version releases (e.g., SF CLI 2.x → 3.x).

**Step 1: Bump develop branch**

Create a PR that runs [`scripts/updateReleaseVersions.mts`](../scripts/updateReleaseVersions.mts) to set every publishable package's `package.json` to the **first odd minor** of the new major — e.g. `68.1.0`, not `68.0.0`:

```bash
node scripts/updateReleaseVersions.mts 68.1.0
```

Nightly's own version-bump logic always enforces an odd minor (see `vscode-publish-extensions.yml`'s `bump-versions` job): if you set the baseline to an even minor like `68.0.0`, the very next nightly run silently corrects it to `68.1.0` on its own anyway. Set it to the odd value directly so the PR's diff matches what actually ships.

After merge, nightlies build from that baseline and tag `v68.1.0-nightly.develop.YYYYMMDD`, incrementing patch each night (`68.1.1`, `68.1.2`, ...).

**Step 2: Build release with manual override**

The normal auto-calculated stable path (`scripts/calculateReleaseVersion.mts`) just increments the prerelease minor by one (`68.1.x` → `68.2.0`), which would skip the actual major version number entirely. To publish the major release as exactly `68.0.0`, after ≥7 days of nightly testing, trigger the release build with a manual version override:

```bash
gh workflow run build-github-release.yml \
  -f prereleaseTag="v68.1.3-nightly.develop.YYYYMMDD" \
  -f releaseVersion="68.0.0"
```

**Step 3: Test and publish**

Follow the standard [Publishing to Marketplace](#publishing-to-marketplace) flow:
- Download and test VSIX from GitHub pre-release
- Mark the stable-packaged GitHub release stable after QA
- Approve the automatically created Marketplace and Open VSX runs

**Note:** Subsequent minor releases (68.0.0 → 68.2.0 → 68.4.0, ...) use auto-calculate and don't require manual version updates — stable releases are always even minors, matching the odd/even convention nightly builds already follow.

## Downloading the .vsix from GitHub Action

### Options

- Download directly from the GitHub Action run. You will find artifacts that are associated with a run at the bottom of the summary screen
- Use the gh cli to download artifacts. `gh run download --dir /dir/where/you/want/the/vsix/files/ 3746978326`. The last arg is the GHA job id. This can be found in the UI or by executing `gh run list`.

**At this stage, it is possible to share the .vsix directly for manual
installation.**

To manually install vsix files you can use the `code` or `code-insiders` cli.

- `code-insiders --install-extension /path/to/the/vsix/iama.vsix`
- or install all downloaded vsix files `find ./vsix/download/path -type f -name "*.vsix" -exec code --install-extension {} \;`

## Generating SHA256

Due to [vscode-vsce#191](https://github.com/Microsoft/vscode-vsce/issues/191)
the .vsix are neither signed nor verified. To ensure that they have not been
tampered with, we generate a SHA256 of the contents and publish that to the
Salesforce developer site (see `vscode:sha256` script).

### Steps

1. `npm run vscode:sha256` will compute the SHA256 for the .vsix generated in
   the previous stage.
1. The SHA256 are appended to the top-level SHA256 file.
1. Finally the file is added to git so that it can be committed.

## Pushing .vsix to Visual Studio Marketplace

### Prerequisite

- You have a personal access token that for the salesforce publisher id that is
  exported as `VSCE_PERSONAL_ACCESS_TOKEN`. Go to [Publishing VS Code Extensions][publish_vscode_ext] for steps on getting your personal access token.
- Or, you have vsce installed and configured with the salesforce publisher id.
- Verify you have access to publish:

```
$ vsce login (publisher name)
```

### Steps

1. `npm run vscode:publish` takes the .vsix that you had _before_ and uploads
   it to the Visual Studio Code Marketplace.

It's **crucial** that you publish the .vsix that you had before so that the
SHA256 match. If you were to repackage, the SHA256 would be different.

## Manual Publish in Open VSX Registry

### Option 1: Using the Open VSX Website UI

1. Log in [Open VSX](https://open-vsx.org/) with the svc-idee-bot github account username and password.
2. In the Open VSX main page, find the settings by clicking the account avatar.
3. Go to the "Extensions" section under settings. Click the "publish extensions" button to drag and drop the vsix file to publish it.

### Option 2: Using the CLI Tool

1. Get the publish token from the LastPass shared folder.
2. Run `npx ovsx publish <vsix-file> -p <token>` locally to publish the vsix file on Open VSX.

# Tips

1. To make a previously unpublished extension publishable:
   1. Add extension to `extensionDependencies` list in `packages/salesforcedx-vscode/package.json`
   2. In extension's `package.json`, set `bugs` and `repository` URLs:
      - `bugs`: `https://github.com/forcedotcom/salesforcedx-vscode/issues`
      - `repository`: `https://github.com/forcedotcom/salesforcedx-vscode`
   3. Add required scripts — modern packages use wireit (see [Build](../docs/Build.md) and [vsce-direct-use](../docs/adr/0017-vsce-package-directly.md)); legacy need `vscode:prepublish`, `vscode:package:legacy`. All need `vscode:sha256`, `vscode:publish`.
   4. Ensure `package.json` has `engines.vscode`, `publisher`, `categories` — nightly builds auto-discover via [`scripts/listVscodeExtensions.mts`](../scripts/listVscodeExtensions.mts) (main bundle first, then alphabetical; no workflow updates needed).

[publish_vscode_ext]: https://code.visualstudio.com/docs/extensions/publish-extension
