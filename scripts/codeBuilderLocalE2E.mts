#! /usr/bin/env node
/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/*
 * One-command local Code Builder e2e loop — the local twin of .github/workflows/codeBuilderE2E.yml.
 *
 * Stands up the real Code Builder container, swaps in the monorepo extensions under test, and runs
 * the container Playwright specs against it. By default it builds the VSIX from your working tree
 * (so you test your live edits); pass --run-id to pull the exact CI artifact instead.
 *
 * This script is the thin, IDEx-specific orchestrator (plan §9.2): the docker lifecycle, org
 * boot-env, seed, swap, and verify gate all live as reusable utilities in the published
 * `@salesforce/playwright-vscode-ext` package (stories 1–3). Everything that stays here is
 * repo-specific wiring — ghcr auth as the dev's own GitHub user, VSIX sourcing/dedup, the scratch
 * org, and the constants (publisher prefix, image ref, fixture path). Because it composes the real
 * utilities against the real image, this script IS the real-docker integration test (plan §15).
 *
 * Prereqs:
 *   - docker running
 *   - gh (GitHub CLI) logged in to github.com — the script pulls the private image as your own
 *     GitHub user (your team has read on the image repo; the package inherits it). Your gh token
 *     needs the read:packages scope; if it doesn't, the script tells you the one-line refresh.
 *     (Falls back to a CR_PAT env var if you'd rather supply your own classic PAT.)
 *   - sf CLI logged in to a dev hub (for phases that need a scratch org)
 *
 * Env: set CB_SKIP_GHCR_LOGIN=1 when the caller has already `docker login`-ed to ghcr (e.g. CI,
 * which authenticates with its GITHUB_TOKEN) so this script skips its own gh/CR_PAT login.
 *
 * Usage: node scripts/codeBuilderLocalE2E.mts [options]
 *   --run-id <id>        Pull the VSIX from that Build All run instead of building locally.
 *   --release-tag <tag>  Pull the VSIX assets from that published GitHub Release (e.g. v68.4.0)
 *                        instead of a Build All run or a local build. Mutually exclusive with --run-id.
 *   --grep <pattern>  Pass through to Playwright to run a subset of specs. A phase/package with no
 *                     matching test is skipped; no match in any phase fails the run.
 *   --only <pkgs>     Run only these package suite(s) (comma-separated, e.g. salesforcedx-vscode-lwc).
 *                     The CI matrix passes one per job to shard the suite under the job timeout.
 *   --no-teardown     Leave the container + scratch org up for debugging (default tears down).
 *   --keep-org        Reuse an existing `minimalTestOrg` scratch org if present (default reuses).
 *   --image-tag <tag> Code Builder image tag (default: latest).
 *   --image <ref>     Full image reference to pull instead of the ghcr image (e.g. a Falcon build
 *                     in the Code Builder team's ECR). Overrides --image-tag. No registry login is
 *                     done for it: `docker login` to that registry first (e.g. `aws ecr
 *                     get-login-password | docker login ...`).
 *   --debug           Run Playwright headed with the inspector (PWDEBUG=1).
 */

import {
  assertVerified,
  createMinimalOrg,
  FIXTURE_MOUNT_PATH,
  MINIMAL_ORG_ALIAS,
  resolveOrgBootEnv,
  restart,
  run as runContainer,
  seedWorkspace,
  swap,
  type BootEnv,
  type CommandRunner,
  type ContainerHandle
} from '@salesforce/playwright-vscode-ext';
import { type ChildProcess, execFileSync, type ExecFileSyncOptions, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  cpSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gitLocalEnv } from './shared/gitLocalEnv.mts';

const REPO_ROOT = resolve(import.meta.dirname, '..');
// Read from env so the orchestrator and the CI workflow's cleanup step (`docker rm -f
// "$CONTAINER_NAME"`) share one name — mirroring ORG_ALIAS below. Otherwise a rename in one file
// silently desyncs from the other and the cleanup's `|| true` quietly no-ops against a stale name,
// leaking an orphaned container on the runner. Falls back to the local default.
const CONTAINER_NAME = process.env.CONTAINER_NAME ?? 'codebuilder-e2e-local';
// Reuse the toolkit's minimal-org alias so createMinimalOrg (used below) and this orchestrator agree
// on one org, and so the CI workflow's create + cleanup steps target the same alias (the workflow
// sets MINIMAL_ORG_ALIAS to this same literal). createMinimalOrg pins this alias internally, so we
// adopt its exported constant rather than an env override it would ignore.
const ORG_ALIAS = MINIMAL_ORG_ALIAS;
// Host port the workbench is published on. The container serves code-server on CONTAINER_PORT
// (58080); the lifecycle `run` maps this host port to it.
const PUBLISHED_PORT = 8123;
const CODE_BUILDER_URL = `http://localhost:${PUBLISHED_PORT}`;
// Publisher prefix swap wipes + installs under (plan §9.2 — repo-specific, not in the utilities).
const PUBLISHER_PREFIX = 'salesforce';
const ARTIFACT_NAME = 'VS Code Extensions';

/*
 * Checked-in fixture project bind-mounted into the container so specs open a workspace with real
 * metadata. The mount path is FIXTURE_MOUNT_PATH from the toolkit (seedWorkspace writes coder.json
 * to point code-server at it), so host and container agree on one constant. The fixture itself is
 * delivered with the container specs (story 6); this orchestrator only mounts it.
 */
const FIXTURE_HOST_DIR = join(
  REPO_ROOT,
  'packages',
  'salesforcedx-vscode-core',
  'test',
  'playwright',
  'fixtures',
  'container-workspace'
);

/*
 * A SECOND, deliberately non-SFDX fixture (no sfdx-project.json). Mounted alongside the DX fixture so
 * the orchestrator can, after the standard container suites run, re-seed coder.json to point
 * code-server here + restart() — giving the "no project open" visibility suites
 * (test:container:noproject) the workspace shape they need. Kept as its own mount (not a subfolder of
 * the DX fixture) so opening it never sees the DX project's sfdx-project.json up the tree.
 */
const NOPROJECT_FIXTURE_HOST_DIR = join(
  REPO_ROOT,
  'packages',
  'salesforcedx-vscode-core',
  'test',
  'playwright',
  'fixtures',
  'container-noproject'
);
/** Where the non-project fixture is bind-mounted in the container (distinct from FIXTURE_MOUNT_PATH). */
const NOPROJECT_MOUNT_PATH = '/home/codebuilder/noproject-workspace';

/*
 * A THIRD fixture: a DX project whose sfdx-project.json lists TWO packageDirectories (force-app +
 * extra-pkg), each with a `classes` folder. Mounted alongside the other two so the orchestrator can,
 * after the standard suites run, re-seed coder.json to point code-server here + restart() — giving the
 * multi-package suites (test:container:multipackage, e.g. apex-log apexGenerateClassMultiPackageDirs)
 * the workspace shape they need (the output-dir picker must list BOTH package dirs' classes folders).
 * Kept as its own mount (not a second packageDirectories entry on the SHARED container-workspace
 * fixture) so the other apex specs' single-package class/trigger-create flows never start prompting a
 * dir picker.
 */
const MULTIPACKAGE_FIXTURE_HOST_DIR = join(
  REPO_ROOT,
  'packages',
  'salesforcedx-vscode-core',
  'test',
  'playwright',
  'fixtures',
  'container-multipackage'
);
/** Where the multi-package fixture is bind-mounted in the container (distinct from the other mounts). */
const MULTIPACKAGE_MOUNT_PATH = '/home/codebuilder/multipackage-workspace';

type Options = {
  runId?: string;
  releaseTag?: string;
  grep?: string;
  teardown: boolean;
  imageTag: string;
  // Full image ref overriding the ghcr image + imageTag (a registry the caller has already logged in to).
  image?: string;
  debug: boolean;
  // Restrict the run to these package(s) (comma-separated). Undefined runs every discovered suite.
  // The CI workflow shards per-package by passing one name per matrix job so the full suite fits in
  // the job timeout; locally you can scope to the package you're iterating on.
  only?: string[];
};

// Reject a missing value or one starting with `--` (a swallowed flag). A single leading `-` stays legal
// (e.g. `--grep '-@slow'`).
const need = (flag: string, value: string | undefined): string => {
  if (value === undefined || value.startsWith('--')) {
    console.error(`Option ${flag} requires a value.`);
    process.exit(2);
  }
  return value;
};

const parseArgs = (argv: string[]): Options => {
  const parsed: Options = { teardown: true, imageTag: 'latest', debug: false };
  // A value-consuming flag given without its value (e.g. trailing `--run-id`) would otherwise read
  // `undefined` and fall through silently — `--run-id` with no value would quietly do a local build
  // instead of the intended artifact run. A flag directly followed by another flag (`--run-id
  // --debug`) is the same mistake: it would swallow `--debug` as the value. Reject both by rejecting a
  // value that begins with `--`, since every flag here is `--xxx`. We deliberately do NOT reject a
  // single leading `-`: that is a legitimate value (e.g. `--grep '-@slow'`, a regex starting with a
  // hyphen), which the stricter `startsWith('-')` check wrongly refused.
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--run-id':
        parsed.runId = need('--run-id', argv[++i]);
        break;
      case '--release-tag':
        parsed.releaseTag = need('--release-tag', argv[++i]);
        break;
      case '--grep':
        parsed.grep = need('--grep', argv[++i]);
        break;
      case '--only':
        parsed.only = need('--only', argv[++i])
          .split(',')
          .map(s => s.trim())
          .filter(Boolean);
        break;
      case '--no-teardown':
        parsed.teardown = false;
        break;
      case '--keep-org': // reuse is already the default; kept for discoverability
        break;
      case '--image-tag':
        parsed.imageTag = need('--image-tag', argv[++i]);
        break;
      case '--image':
        parsed.image = need('--image', argv[++i]);
        break;
      case '--debug':
        parsed.debug = true;
        break;
      case '-h':
      case '--help':
        console.log('See header of scripts/codeBuilderLocalE2E.mts for usage.');
        process.exit(0);
        break;
      default:
        console.error(`Unknown option: ${arg}`);
        process.exit(2);
    }
  }
  return parsed;
};

const log = (msg: string): void => console.log(`\n==> ${msg}`);

/*
 * Every external command carries a timeout so a wedged `gh`/`git`/`sf`/`docker` call can't hang the
 * whole loop forever (the toolkit's own CommandRunner does the same). Metadata reads are quick, so a
 * couple of minutes is a generous ceiling; the long-running VSIX build/download get their own larger
 * ceilings where they're spawned.
 */
const CAPTURE_TIMEOUT_MS = 2 * 60_000;
const BUILD_TIMEOUT_MS = 30 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
// The image pull and the per-package spec run get generous ceilings — high enough never to trip a
// healthy run, low enough to kill a truly wedged child instead of hanging the loop forever (the
// header's "every external command carries a timeout" guarantee). The pull runs async (see runAsync)
// so its timer fires on time; the specs spawnSync timeout is OS-enforced on the child.
const PULL_TIMEOUT_MS = 15 * 60_000;
const SPECS_TIMEOUT_MS = 35 * 60_000;

/* execFileSync wrappers: `capture` returns stdout; both bound by a timeout so nothing hangs forever. */
const capture = (file: string, args: string[], options?: Pick<ExecFileSyncOptions, 'cwd' | 'env'>): string =>
  execFileSync(file, args, { ...options, encoding: 'utf-8', timeout: CAPTURE_TIMEOUT_MS }).trim();
const tryCapture = (file: string, args: string[]): string | null => {
  try {
    return capture(file, args);
  } catch {
    return null;
  }
};

/*
 * Async, timeout-guarded child runner for the long, backgroundable steps (VSIX build/download and
 * the image pull). Several can be in flight at once (build + pull overlap), so we track them in a Set
 * and SIGKILL any survivors in cleanup. Output goes straight to a per-child log file (not a pipe we'd
 * have to drain) to avoid pipe-buffer backpressure stalling the child, and is surfaced only on
 * failure. Logs live under vsixDir, which cleanup removes.
 */
const activeChildren = new Set<ChildProcess>();
const runAsync = (
  file: string,
  args: string[],
  asyncOpts: { vsixDir: string; cwd?: string; timeoutMs: number }
): Promise<void> =>
  new Promise((res, rej) => {
    const logFile = join(asyncOpts.vsixDir, `child-${activeChildren.size}-${Date.now()}.log`);
    const fd = openSync(logFile, 'w');
    const child = spawn(file, args, { cwd: asyncOpts.cwd, stdio: ['ignore', fd, fd] });
    activeChildren.add(child);
    let settled = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, asyncOpts.timeoutMs);
    const finish = (err?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      closeSync(fd);
      activeChildren.delete(child);
      if (err) {
        try {
          process.stderr.write(readFileSync(logFile, 'utf-8'));
        } catch {
          /* best-effort log dump */
        }
        rej(err);
      } else {
        res();
      }
    };
    child.on('error', err => finish(err));
    child.on('close', code => {
      if (timedOut) {
        finish(new Error(`${file} ${args.join(' ')} timed out after ${asyncOpts.timeoutMs}ms`));
      } else if (code === 0) {
        finish();
      } else {
        finish(new Error(`${file} ${args.join(' ')} exited ${code ?? 'null'}`));
      }
    });
  });

/* --- preflight -------------------------------------------------------------
 * Assume a teammate's box has none of the required tooling. Check every external
 * dependency up front, collect ALL problems, and print one consolidated report with
 * copy-paste fixes — a failure five minutes into a container pull is a bad first run.
 */
const onMac = process.platform === 'darwin';
const brewOr = (formula: string, other: string): string => (onMac ? `brew install ${formula}` : other);

const has = (file: string): boolean => spawnSync(file, ['--version'], { stdio: 'ignore' }).status === 0;

/* sf can run through pnpm dlx (@salesforce/cli), so a missing global install is a warning, not a
 * blocker for the calls this script makes directly (resolveOrgBootEnv, via sfRunner below). Note:
 * the toolkit's createMinimalOrg invokes `sf` directly, so org create/reuse still needs a real sf
 * install. docker and gh must be installed. */
/*
 * A CommandRunner (the toolkit's injection seam) that routes `sf` through the pnpm fallback when sf
 * isn't on PATH, so resolveOrgBootEnv works on a box without a global sf install — the same
 * convenience the scratch-org helpers below rely on. Non-`sf` files pass straight through.
 */
const createSfRunner =
  (sfInstalled: boolean): CommandRunner =>
  (file, args) => {
    // Bound like capture() above — resolveOrgBootEnv's `sf org auth show-access-token` is a quick
    // metadata read, so CAPTURE_TIMEOUT_MS is a generous ceiling that still prevents an indefinite hang.
    if (file === 'sf' && !sfInstalled) {
      return execFileSync('pnpm', ['dlx', '@salesforce/cli', ...args], {
        encoding: 'utf-8',
        timeout: CAPTURE_TIMEOUT_MS
      });
    }
    return execFileSync(file, args, { encoding: 'utf-8', timeout: CAPTURE_TIMEOUT_MS });
  };

const preflight = (opts: Options): void => {
  const problems: string[] = [];
  if (!has('docker')) {
    problems.push(
      'docker — not installed. Needed to run the Code Builder image.\n' +
        `      Install Docker Desktop: ${brewOr('--cask docker', 'https://docs.docker.com/engine/install/')}`
    );
  } else if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
    problems.push('docker — installed but the daemon is not running. Start Docker Desktop and re-run.');
  }

  // Ambient registry auth or a PAT skips ghcr login. Artifact downloads check gh separately.
  if (opts.image === undefined && !process.env.CB_SKIP_GHCR_LOGIN && !process.env.CR_PAT) {
    if (!has('gh')) {
      problems.push(
        'gh (GitHub CLI) — not installed. Used to authenticate the image pull as your GitHub user.\n' +
          `      Install: ${brewOr('gh', 'https://github.com/cli/cli#installation')}, then: gh auth login\n` +
          '      (Or set CR_PAT to a classic PAT with read:packages, SSO-authorized for forcedotcom.)'
      );
    } else if (spawnSync('gh', ['auth', 'status', '-h', 'github.com'], { stdio: 'ignore' }).status !== 0) {
      problems.push('gh (GitHub CLI) — not logged in to github.com. Run: gh auth login');
    }
  }

  if (problems.length > 0) {
    console.error('\nMissing prerequisites — fix these and re-run:\n');
    for (const p of problems) {
      console.error(`  • ${p}\n`);
    }
    process.exit(1);
  }
};

/* --- ghcr login: your own GitHub identity via gh, no shared token ---------- */
const dockerLogin = (user: string, token: string): boolean =>
  // stdin must be a pipe for `input`/--password-stdin to land; 'ignore' would close it and log in blank.
  spawnSync('docker', ['login', 'ghcr.io', '-u', user, '--password-stdin'], {
    input: token,
    stdio: ['pipe', 'ignore', 'ignore']
  }).status === 0;

/*
 * The VSIX version isn't release-bumped, so it matches the marketplace build too — the semver can't
 * tell you whether you're testing shipping or pre-release bytes. Log the real provenance instead:
 * for --run-id, the source run's workflow/branch/commit/timestamp; for a local build, your git HEAD.
 */
const logRunProvenance = (runId: string): void => {
  const raw = tryCapture('gh', [
    'run',
    'view',
    runId,
    '-R',
    'forcedotcom/salesforcedx-vscode',
    '--json',
    'workflowName,displayTitle,headBranch,headSha,event,createdAt,url'
  ]);
  log('VSIX under test — provenance');
  if (raw) {
    const m = JSON.parse(raw);
    console.log('    Built by the upstream run:');
    console.log(`      Source run:   ${m.url}`);
    console.log(`      Workflow:     ${m.workflowName}`);
    console.log(`      Trigger:      ${m.event}`);
    console.log(`      Branch:       ${m.headBranch}`);
    console.log(`      Commit:       ${m.headSha}`);
    console.log(`      Commit title: ${m.displayTitle}`);
    console.log(`      Built at:     ${m.createdAt} (UTC)`);
  } else {
    console.log(`    Could not resolve run ${runId} metadata (run may be expired/deleted).`);
  }
  console.log('    NOTE: the VSIX semver is not release-bumped, so it also matches the marketplace build.');
};

const logReleaseProvenance = (releaseTag: string): void => {
  const raw = tryCapture('gh', [
    'release',
    'view',
    releaseTag,
    '-R',
    'forcedotcom/salesforcedx-vscode',
    '--json',
    'tagName,name,targetCommitish,publishedAt,url'
  ]);
  log('VSIX under test — provenance');
  if (raw) {
    const r = JSON.parse(raw);
    console.log('    Built by the published release:');
    console.log(`      Release:      ${r.url}`);
    console.log(`      Tag:          ${r.tagName}`);
    console.log(`      Name:         ${r.name}`);
    console.log(`      Target:       ${r.targetCommitish}`);
    console.log(`      Published at: ${r.publishedAt}`);
  } else {
    console.log(`    Could not resolve release ${releaseTag} metadata (tag may not exist).`);
  }
};

const logLocalProvenance = (): void => {
  const sha = tryCapture('git', ['rev-parse', 'HEAD']) ?? 'unknown';
  const branch = tryCapture('git', ['rev-parse', '--abbrev-ref', 'HEAD']) ?? 'unknown';
  const dirty = tryCapture('git', ['status', '--porcelain']);
  log('VSIX under test — provenance');
  console.log('    Built locally from your working tree:');
  console.log(`      Branch:       ${branch}`);
  console.log(`      Commit:       ${sha}${dirty ? ' (+ uncommitted changes)' : ''}`);
  console.log('    NOTE: the VSIX semver is not release-bumped, so it also matches the marketplace build.');
};

/*
 * vsce names the VSIX "<name>-<version>.vsix" from package.json (not the dir name). Some packages
 * (core, lwc, lightning, apex-debugger, apex-oas) also build a legacy VSIX pinned to an older
 * version (e.g. 67.0.0) alongside the modern one; collecting both would unpack two override dirs
 * per extension and fail the verify gate ("found 2 override dirs"). So resolve each package's own
 * modern (own-version) VSIX name and keep only that, skipping the legacy dupe. Returns null for a
 * dir with no readable package.json (not an extension dir).
 */
const modernVsixName = (pkgDir: string): string | null => {
  try {
    const { name, version } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf-8'));
    if (!name || !version) {
      return null;
    }
    return `${name}-${version}.vsix`;
  } catch {
    return null;
  }
};

/*
 * Discover packages declaring the script for a workspace phase. Selected suites run serially:
 * authenticated phases share a container, and no-org gets a fresh container with its own swap.
 * Core sorts first (to smoke-test the fixture), then the rest alphabetically.
 */
const discoverPackagesWithScript = (scriptName: string): string[] => {
  const packagesDir = join(REPO_ROOT, 'packages');
  const CORE = 'salesforcedx-vscode-core';
  return readdirSync(packagesDir)
    .filter(pkg => {
      try {
        // Untyped JSON.parse to match this file's other package.json reads (e.g. modernVsixName).
        const { scripts } = JSON.parse(readFileSync(join(packagesDir, pkg, 'package.json'), 'utf-8'));
        return Boolean(scripts?.[scriptName]);
      } catch {
        return false;
      }
    })
    .toSorted((a, b) => (a === CORE ? -1 : b === CORE ? 1 : a.localeCompare(b)));
};

/* --- gather the VSIX under test (backgroundable) --------------------------- */
const acquireVsix = async (opts: Options, vsixDir: string): Promise<string[]> => {
  if (opts.runId) {
    // `gh run download` needs gh both INSTALLED and AUTHENTICATED. The preflight only checks gh auth
    // when it owns the login (skipped under CB_SKIP_GHCR_LOGIN / CR_PAT — exactly the CI path, which
    // always passes --run-id), so re-check both here. Otherwise an expired/under-scoped token sails
    // through and surfaces only as a raw crash from `gh run download` mid-run.
    if (!has('gh')) {
      console.error('--run-id needs the gh CLI to download the artifact. Install gh and run: gh auth login');
      process.exit(1);
    }
    if (spawnSync('gh', ['auth', 'status', '-h', 'github.com'], { stdio: 'ignore' }).status !== 0) {
      console.error(
        '--run-id needs gh authenticated to github.com — run `gh auth login` (or refresh an expired token).'
      );
      process.exit(1);
    }
    log(`Downloading VSIX artifact from Build All run ${opts.runId}`);
    await runAsync(
      'gh',
      ['run', 'download', opts.runId, '-n', ARTIFACT_NAME, '-D', vsixDir, '-R', 'forcedotcom/salesforcedx-vscode'],
      { vsixDir, timeoutMs: DOWNLOAD_TIMEOUT_MS }
    );
    logRunProvenance(opts.runId);
  } else if (opts.releaseTag) {
    // Same gh install/auth requirement as --run-id (gh release download, not a logged-in-package pull).
    if (!has('gh')) {
      console.error('--release-tag needs the gh CLI to download release assets. Install gh and run: gh auth login');
      process.exit(1);
    }
    if (spawnSync('gh', ['auth', 'status', '-h', 'github.com'], { stdio: 'ignore' }).status !== 0) {
      console.error(
        '--release-tag needs gh authenticated to github.com — run `gh auth login` (or refresh an expired token).'
      );
      process.exit(1);
    }
    log(`Downloading VSIX assets from release ${opts.releaseTag}`);
    // build-github-release.yml attaches VSIXs directly as release assets (no companion workflow-run
    // artifact) alongside SHA256.md — the -p glob keeps only the former.
    await runAsync(
      'gh',
      ['release', 'download', opts.releaseTag, '-D', vsixDir, '-p', '*.vsix', '-R', 'forcedotcom/salesforcedx-vscode'],
      { vsixDir, timeoutMs: DOWNLOAD_TIMEOUT_MS }
    );
    logReleaseProvenance(opts.releaseTag);
  } else {
    log('Building VSIX from your working tree (pnpm vscode:package) — running alongside docker + org setup');
    await runAsync('pnpm', ['vscode:package'], { vsixDir, cwd: REPO_ROOT, timeoutMs: BUILD_TIMEOUT_MS });
    // vscode:package drops a .vsix in each package dir; gather them the way CI's Build All does,
    // keeping only each package's own-version (modern) VSIX (see modernVsixName).
    const packagesDir = join(REPO_ROOT, 'packages');
    for (const pkg of readdirSync(packagesDir)) {
      const pkgDir = join(packagesDir, pkg);
      let entries: string[];
      try {
        entries = readdirSync(pkgDir);
      } catch {
        continue;
      }
      const modernVsix = modernVsixName(pkgDir);
      for (const f of entries.filter(e => e === modernVsix)) {
        cpSync(join(pkgDir, f), join(vsixDir, f));
      }
    }
    logLocalProvenance();
  }
  const vsixPaths = readdirSync(vsixDir)
    .filter(f => f.endsWith('.vsix'))
    .map(f => join(vsixDir, f));
  if (vsixPaths.length === 0) {
    console.error('No VSIX found to test');
    process.exit(1);
  }
  log(`Testing ${vsixPaths.length} VSIX from ${vsixDir}`);
  return vsixPaths;
};

/*
 * Pull the image asynchronously (via spawn) rather than the toolkit's synchronous `pull`: an async
 * child doesn't block the event loop — so the concurrent VSIX build/download timer fires on time —
 * and it can overlap the org create/reuse below. Retry a few times to ride out a transient ghcr
 * hiccup, matching the retry the toolkit's synchronous runner gave the old `pull` call.
 */
const pullImage = async (image: string, opts: Options, vsixDir: string): Promise<void> => {
  log(`Pulling ${image}`);
  const attempts = 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await runAsync('docker', ['pull', image], { vsixDir, timeoutMs: PULL_TIMEOUT_MS });
      return;
    } catch {
      if (attempt < attempts) {
        log(`Image pull attempt ${attempt}/${attempts} failed; retrying…`);
      }
    }
  }
  if (opts.image) {
    console.error(
      `\nCould not pull ${image} (--image set — relying on the caller's ambient docker login to its registry).\n` +
        '    Check that you are logged in to that registry (for ECR, logins expire after 12 hours) and that the\n' +
        '    image reference exists.'
    );
  } else if (process.env.CB_SKIP_GHCR_LOGIN) {
    // Login here was the caller's ambient `docker login` (in CI, the job GITHUB_TOKEN), not gh/CR_PAT,
    // so the gh/CR_PAT remediation would point at the wrong cause. A 403 means that ambient login lacks
    // read on the image repo, or the requested tag does not exist.
    console.error(
      `\nCould not pull ${image} (CB_SKIP_GHCR_LOGIN set — relying on the caller's ambient docker login).\n` +
        '    A 403 here means that login (in CI, the job GITHUB_TOKEN) lacks read on the image repo, or the\n' +
        "    image tag does not exist. Check the job's packages:read permission and the --image-tag value."
    );
  } else {
    console.error(
      '\nCould not pull the Code Builder image (a 403 here is usually a missing scope, not bad creds).\n' +
        '    ghcr requires the read:packages scope, which a default `gh auth login` does not request. Add it:\n' +
        '        gh auth refresh -h github.com -s read:packages\n' +
        '    then re-run. If it still fails, your GitHub account may lack read on the image repo.\n' +
        '    (Or set CR_PAT to a classic PAT with read:packages, SSO-authorized for forcedotcom.)'
    );
  }
  process.exit(1);
};

/*
 * Ensure the minimal scratch org exists, delegating to the toolkit's createMinimalOrg (used by nearly
 * every other package's fixtures) instead of hand-rolling the temp-project + `sf org create scratch`
 * scaffolding. It reuses an existing minimalTestOrg when present and otherwise creates one — EXCEPT in
 * CI, where createMinimalOrg's requireOrgInCI intentionally refuses to create, so the
 * codeBuilderE2E.yml workflow creates the org up front (matching coreE2E et al.) and this call just
 * reuses it. Resolve the boot token only when an authenticated phase is selected.
 */
const prepareBootAuth = async () => {
  const sfInstalled = has('sf');
  if (!sfInstalled) {
    log('sf CLI not found on PATH — falling back to `pnpm dlx @salesforce/cli` (slower; consider a global install).');
  }
  const sfRunner = createSfRunner(sfInstalled);
  try {
    log(`Ensuring scratch org ${ORG_ALIAS} (reuse if present, else create)`);
    await createMinimalOrg();
  } catch (err) {
    console.error(`Scratch org setup failed: ${err instanceof Error ? err.message : String(err)}`);
    console.error(
      '    In CI the org must be created by the workflow first; locally, ensure a dev hub is set as default\n' +
        '    (sf org login web --set-default-dev-hub).'
    );
    process.exit(1);
  }

  return {
    bootEnv: resolveOrgBootEnv(ORG_ALIAS, { runner: sfRunner }),
    authExtraOrgs: (containerName: string) => authExtraOrgsIntoContainer(containerName, sfRunner)
  };
};

const setUpImage = async (image: string, opts: Options, vsixDir: string): Promise<void> => {
  if (opts.image) {
    log(`Skipping ghcr login (--image set — using ambient docker auth for ${image})`);
  } else if (process.env.CB_SKIP_GHCR_LOGIN) {
    // The caller already authenticated docker to ghcr (e.g. CI's `docker login` with GITHUB_TOKEN).
    log('Skipping ghcr login (CB_SKIP_GHCR_LOGIN set — using ambient docker auth)');
  } else if (process.env.CR_PAT) {
    log('Logging in to ghcr.io');
    // Explicit PAT wins if provided (classic PAT with read:packages, SSO-authorized for forcedotcom).
    // GitHub accepts any non-empty username with a PAT, so 'oauth' is a safe placeholder here.
    if (!dockerLogin('oauth', process.env.CR_PAT)) {
      console.error('docker login with CR_PAT failed — the token is empty or malformed.');
      process.exit(1);
    }
  } else {
    log('Logging in to ghcr.io');
    // Preflight guaranteed gh is installed and logged in to github.com. Pull as the dev's own user.
    const user = tryCapture('gh', ['api', 'user', '-q', '.login']);
    const token = tryCapture('gh', ['auth', 'token', '-h', 'github.com']);
    if (!user || !token) {
      console.error('Could not read your GitHub identity from gh — run `gh auth login` and re-run.');
      process.exit(1);
    }
    // Login validates the credential, not its scopes — it succeeds even without read:packages. The
    // scope (and repo-access) check happens at pull time, so a scope problem surfaces there.
    if (!dockerLogin(user, token)) {
      console.error('docker login to ghcr.io failed — your gh credential looks invalid. Try `gh auth login`.');
      process.exit(1);
    }
  }

  await pullImage(image, opts, vsixDir);
};

/*
 * Auth additional pre-created orgs INTO the running container (beyond the boot org). The image's boot
 * script authenticates only one org (SF_ACCESS_TOKEN/INSTANCE_URL); multi-org specs (org picker/switch,
 * non-tracking, Dreamhouse) need more. `CB_EXTRA_ORG_ALIASES` (comma-separated host aliases the CI
 * workflow pre-created) drives this: for each we resolve its access token + instance URL on the host
 * and run `sf org login access-token` INSIDE the container so the alias resolves there too. Called
 * AFTER the restart (the restart re-runs the image's boot org auth, which re-initializes the auth dir
 * and would wipe an earlier login); the org extension reads the org list fresh on each picker open, so
 * a login before the specs run is enumerated without a window reload. No-op when the env var is unset.
 * The boot org stays the default; specs that switch to an extra org save/restore the default themselves.
 */
const authExtraOrgsIntoContainer = (containerName: string, sfRunner: CommandRunner): void => {
  const aliases = (process.env.CB_EXTRA_ORG_ALIASES ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (aliases.length === 0) {
    return;
  }
  // Exec as the `codebuilder` user (NOT the default root): the workbench/extension run as codebuilder
  // and read its ~/.sf, so a login done as root (in /root/.sf) is invisible to the org picker. A bash
  // LOGIN shell (`-lc`) sources codebuilder's profile so `sf` is on PATH and HOME=/home/codebuilder.
  // SF_*_DISABLE_TELEMETRY suppresses the CLI first-run notice; extraEnv carries the org access token.
  const execInContainer = (script: string, extraEnv: Record<string, string> = {}) => {
    const envArgs = Object.entries({
      SF_DISABLE_TELEMETRY: 'true',
      SFDX_DISABLE_TELEMETRY: 'true',
      ...extraEnv
    }).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
    return spawnSync('docker', ['exec', '-i', '-u', 'codebuilder', ...envArgs, containerName, 'bash', '-lc', script], {
      encoding: 'utf-8',
      timeout: CAPTURE_TIMEOUT_MS
    });
  };

  for (const alias of aliases) {
    log(`Authenticating extra org '${alias}' into the container`);
    // Auth each extra org the SAME way the image boots the default org: via its real access token +
    // instance URL (`sf org login access-token`), NOT sfdx-url. `sf org display --verbose --json`
    // REDACTS sfdxAuthUrl on recent CLIs (the #7718 redaction class), so a url-based login fails
    // INVALID_SFDX_AUTH_URL. resolveOrgBootEnv reads the UN-redacted token via `sf org auth
    // show-access-token` — exactly the source the boot env uses — routed through sfRunner (npx-sf
    // fallback). A resolve failure is a warning, not fatal (that org's specs will then fail loudly).
    let orgEnv: BootEnv;
    try {
      orgEnv = resolveOrgBootEnv(alias, { runner: sfRunner });
    } catch (err) {
      console.warn(
        `    WARNING: could not resolve access token / instance URL for '${alias}' on the host — skipping. ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      continue;
    }
    // Token via SF_ACCESS_TOKEN env, instance URL via flag; --no-prompt skips the "access tokens are
    // less secure" confirmation. This mirrors the container's own boot-time org login.
    const login = execInContainer(
      `sf org login access-token --instance-url ${orgEnv.instanceUrl} --alias ${alias} --no-prompt`,
      { SF_ACCESS_TOKEN: orgEnv.accessToken }
    );
    if (login.status !== 0) {
      console.warn(`    WARNING: 'sf org login access-token' for '${alias}' failed inside the container:`);
      if (login.stdout?.trim()) {
        console.warn(`      stdout: ${login.stdout.trim()}`);
      }
      if (login.stderr?.trim()) {
        console.warn(`      stderr: ${login.stderr.trim()}`);
      }
    }
  }

  // `org login access-token` sets the newly-authed org as the project's default when none is set yet
  // (confirmed: not an explicit flag here, just the CLI's own behavior) — so authing N extra orgs can
  // silently hand the project default to one of THEM instead of the boot org, and because
  // `.sf/config.json` lives in the bind-mounted fixture, that sticks for every spec in this run (and,
  // without the pre-boot reset above, every future run too). Force it back to the boot org explicitly
  // rather than relying on login-ordering side effects.
  //
  // The boot org has NO alias registered inside the container (sfdx-org-auth.sh logs it in via the
  // injected token/username, not `sf alias set`) — `sf config set target-org minimalTestOrg` would
  // fail with an unresolvable-reference error. Resolve its username on the HOST (where the alias IS
  // registered) and target the username instead, which resolves inside the container too.
  let bootUsername: string | undefined;
  try {
    const display = JSON.parse(sfRunner('sf', ['org', 'display', '-o', ORG_ALIAS, '--json']));
    bootUsername = display.result?.username;
  } catch (err) {
    console.warn(
      `    WARNING: could not resolve '${ORG_ALIAS}'s username on the host — skipping default-org restore. ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
  if (bootUsername) {
    const restore = execInContainer(`cd ${FIXTURE_MOUNT_PATH} && sf config set target-org ${bootUsername}`);
    if (restore.status !== 0) {
      console.warn(`    WARNING: could not restore '${ORG_ALIAS}' as the project default after extra-org auth:`);
      if (restore.stderr?.trim()) {
        console.warn(`      stderr: ${restore.stderr.trim()}`);
      }
      if (restore.stdout?.trim()) {
        console.warn(`      stdout: ${restore.stdout.trim()}`);
      }
    }
  }
};

/*
 * Re-seed coder.json to a NO-FOLDER window (empty query, no `folder` key) for the nofolder phase.
 * seedWorkspace always writes `{query: {folder: …}}` against a recorded mount, so it can't express
 * "open with no folder at all" — the shape metadata createProjectEmptyWindow needs. This mirrors seed.ts's SEED_SCRIPT (atomic writes via mktemp+mv, disable workspace trust,
 * chown to codebuilder) but sets an empty query. Writes as root (docker exec default); a failure is
 * fatal for the phase, surfaced by the caller. Kept here (orchestrator re-seed logic), NOT in the
 * toolkit, per the no-folder-case scope.
 */
const NO_FOLDER_SEED_SCRIPT = `
set -e
command -v jq >/dev/null 2>&1 || { echo "seed: jq not found in container (nofolder seed requires jq)" >&2; exit 127; }
coder=/home/codebuilder/.local/share/code-server/coder.json
settings=/home/codebuilder/.local/share/code-server/User/settings.json
mkdir -p "$(dirname "$coder")" "$(dirname "$settings")"
ctmp="$(mktemp)"
jq -n '{query: {}}' > "$ctmp"
mv "$ctmp" "$coder"
stmp="$(mktemp)"
current="$(jq . "$settings" 2>/dev/null || echo '{}')"
printf '%s' "$current" | jq '.["security.workspace.trust.enabled"] = false' > "$stmp"
mv "$stmp" "$settings"
chown codebuilder:codebuilder "$coder" "$settings"
`;

const seedNoFolder = (containerName: string): void => {
  const res = spawnSync('docker', ['exec', containerName, 'bash', '-c', NO_FOLDER_SEED_SCRIPT], {
    encoding: 'utf-8',
    timeout: CAPTURE_TIMEOUT_MS
  });
  if ((res.status ?? 1) !== 0) {
    throw new Error(
      `seedNoFolder failed for container "${containerName}" (status ${res.status ?? 'null'}): ${
        res.stderr?.trim() || res.stdout?.trim() || 'no output'
      }`
    );
  }
};

const DX_ORG_STATE_DIRS = ['.sf', '.sfdx'];
const REMOVE_DX_ORG_STATE_ARGS = ['-rf', '--', ...DX_ORG_STATE_DIRS.map(dir => `${FIXTURE_MOUNT_PATH}/${dir}`)];

const isDxOrgStatePermissionError = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  (error.code === 'EACCES' || error.code === 'EPERM' || error.code === 'ENOTEMPTY');

const makeDxOrgStateHostWritable = (path: string): void => {
  let info;
  try {
    info = lstatSync(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
  if (info.isSymbolicLink()) return;
  const directory = info.isDirectory();
  // Docker Desktop maps container ownership to the host user, but container root does not have
  // macOS root privileges. Restore only owner access on these disposable auth-state paths.
  chmodSync(path, (info.mode & 0o777) | (directory ? 0o700 : 0o600));
  if (directory) {
    for (const name of readdirSync(path)) makeDxOrgStateHostWritable(join(path, name));
  }
};

const clearDxOrgStateFromHost = (fixtureHostDir: string): void => {
  try {
    for (const dir of DX_ORG_STATE_DIRS) {
      rmSync(join(fixtureHostDir, dir), { recursive: true, force: true });
    }
  } catch (error) {
    if (!isDxOrgStatePermissionError(error)) throw error;
    for (const dir of DX_ORG_STATE_DIRS) makeDxOrgStateHostWritable(join(fixtureHostDir, dir));
    for (const dir of DX_ORG_STATE_DIRS) {
      rmSync(join(fixtureHostDir, dir), { recursive: true, force: true });
    }
  }
};

const clearDxOrgStateInTemporaryContainer = (image: string, fixtureHostDir: string): void => {
  capture('docker', [
    'run',
    '--rm',
    '--platform',
    'linux/amd64',
    '--user',
    'root',
    '--mount',
    `type=bind,source=${fixtureHostDir},target=${FIXTURE_MOUNT_PATH}`,
    '--entrypoint',
    'rm',
    image,
    ...REMOVE_DX_ORG_STATE_ARGS
  ]);
};

const clearDxOrgStateBeforeBoot = (image: string, fixtureHostDir: string): void => {
  try {
    clearDxOrgStateFromHost(fixtureHostDir);
  } catch (error) {
    if (!isDxOrgStatePermissionError(error)) throw error;
    clearDxOrgStateInTemporaryContainer(image, fixtureHostDir);
  }
};

const LIVE_DX_ORG_CLEANUP = `
# Stop writers in this disposable container without relying on Supervisor. Linux excludes the
# calling shell and PID 1 (the image's entrypoint) from kill -1. There may be nobody left to signal.
kill -STOP -- -1 2>/dev/null || true
exec rm "$@"
`;

const clearDxOrgState = ({ name, imageRef }: ContainerHandle, fixtureHostDir: string): void => {
  try {
    capture('docker', [
      'exec',
      '-u',
      'root',
      name,
      'bash',
      '-c',
      LIVE_DX_ORG_CLEANUP,
      'rm',
      ...REMOVE_DX_ORG_STATE_ARGS
    ]);
  } catch (error) {
    // The host fixture outlives the container. Try its host permissions before using the Linux-only
    // temporary-container fallback; a failed rm must still surface.
    if (
      !(error instanceof Error && 'stderr' in error && typeof error.stderr === 'string') ||
      !/^Error response from daemon: (?:No such container: .+|container [a-f0-9]+ is not running)$/iu.test(
        error.stderr.trim()
      )
    ) {
      throw error;
    }
    clearDxOrgStateBeforeBoot(imageRef, fixtureHostDir);
  }
};

const resetDxFixture = (image: string, fixtureHostDir: string): void => {
  // Pre-boot reset runs before any container exists for this run, so it cannot exec into one.
  // Repair host-visible owner permissions first (Docker Desktop maps bind-mount ownership to the
  // macOS user); if Linux host ownership still blocks deletion, use a throwaway root container.
  // Stale org state poisons the next group, so deletion failures must propagate.
  clearDxOrgStateBeforeBoot(image, fixtureHostDir);
  const gitOptions = { cwd: fixtureHostDir, env: { ...process.env, ...gitLocalEnv } };

  // Specs that scaffold a throwaway artifact (unique Date.now()-suffixed classes/components, so a
  // single run never collides with itself) rely on each PACKAGE's own cleanup to remove it — but
  // nothing removes it ACROSS runs, and this fixture is bind-mounted, so every throwaway file from
  // every run ever executed here accumulates forever (confirmed: 78 stray files vs. 8 seeded ones
  // after a day of runs). A classes/ directory that large plausibly contributes to the Explorer-tree
  // timeouts seen in unrelated specs. The fixture's own .gitignore already encodes exactly which
  // paths are the intentional seed set (everything else under force-app/**, scripts/** is ignored) —
  // reuse that distinction instead of hardcoding every spec's naming convention: `git clean -X` only
  // removes IGNORED files, never a tracked seed file, so this can't delete something intentional even
  // if the ignore list is wrong. `manifest/` isn't ignored (it's just untracked), so remove it plainly.
  capture('git', ['clean', '-fdX', 'force-app', 'scripts'], gitOptions);
  rmSync(join(fixtureHostDir, 'manifest'), { recursive: true, force: true });

  // A different flavor of the same problem: a run can mutate a TRACKED fixture file in place (e.g.
  // settings upserts rewrite .vscode/settings.json; specs once edited the seeded classes). Because
  // the fixture is bind-mounted, that edit would carry into the next run, where a seeded file that
  // diverges from the boot org's copy surfaces as a real deploy conflict. `git clean` only touches
  // ignored/untracked paths, so it can't fix a tracked file; restore every tracked file in the
  // fixture from the index too.
  capture('git', ['checkout', '--', '.'], gitOptions);
};

const phases = [
  { name: 'dx-project', script: 'test:container', fixturePath: FIXTURE_MOUNT_PATH },
  { name: 'no-project', script: 'test:container:noproject', fixturePath: NOPROJECT_MOUNT_PATH },
  { name: 'no-folder', script: 'test:container:nofolder', fixturePath: undefined },
  { name: 'multi-package', script: 'test:container:multipackage', fixturePath: MULTIPACKAGE_MOUNT_PATH },
  { name: 'no-org', script: 'test:container:noorg', fixturePath: FIXTURE_MOUNT_PATH }
] as const;

type Phase = (typeof phases)[number];
type SelectedPhase = Phase & { packages: string[] };
type Suite = { pkg: string; phase: Phase; env: NodeJS.ProcessEnv };

const phaseIo = {
  listSuite: ({ pkg, phase, env }: Suite): { output: string; failure?: string } => {
    const listing = spawnSync(
      'npm',
      ['run', phase.script, '-w', pkg, '--', '--list', '--reporter=list', '--pass-with-no-tests'],
      { cwd: REPO_ROOT, env, encoding: 'utf-8', timeout: CAPTURE_TIMEOUT_MS }
    );
    const output = [listing.stdout, listing.stderr].filter(Boolean).join('\n').trim();
    return listing.error || listing.status !== 0
      ? { output, failure: listing.error?.message ?? `npm exited with ${listing.signal ?? listing.status}` }
      : { output };
  },
  runSuite: ({ pkg, phase, env }: Suite): boolean =>
    spawnSync('npm', ['run', phase.script, '-w', pkg], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env,
      timeout: SPECS_TIMEOUT_MS
    }).status === 0,
  removeStaleContainer: (name: string) => {
    // Docker treats an already-absent container as success with --force.
    capture('docker', ['rm', '-f', name]);
  },
  resetDxFixture,
  boot: runContainer,
  makeMountsWritable: ({ name, mounts }: ContainerHandle) => {
    // Bind mounts keep host ownership. a+rwX lets the workbench write without making every file executable.
    for (const { containerPath } of mounts) {
      capture('docker', ['exec', '-u', 'root', name, 'chmod', '-R', 'a+rwX', containerPath]);
    }
  },
  seed: (handle: ContainerHandle, fixturePath: Phase['fixturePath']) => {
    if (fixturePath === undefined) {
      seedNoFolder(handle.name);
    } else {
      seedWorkspace(handle, { fixturePath });
    }
  },
  swap: (handle: ContainerHandle, vsixPaths: string[]) =>
    swap(handle.name, vsixPaths, { publisherPrefix: PUBLISHER_PREFIX }),
  restartAndVerify: async (handle: ContainerHandle, manifest: ReturnType<typeof swap>) => {
    await restart(handle);
    assertVerified(handle.name, manifest);
  },
  clearDxOrgState,
  teardown: ({ name }: ContainerHandle): void => {
    capture('docker', ['rm', '-f', name]);
  },
  recentLogs: (handle: ContainerHandle) =>
    tryCapture('docker', ['logs', handle.name])?.split('\n').slice(-40).join('\n')
};

type BootAuth = Awaited<ReturnType<typeof prepareBootAuth>>;

/** Select suites, verify the workbench after each transition, and return the CLI exit status. */
export const runCodeBuilderPhases = async (
  opts: Pick<Options, 'only' | 'grep' | 'debug' | 'teardown'>,
  {
    image,
    prepare,
    prepareBootAuth: prepareAuth,
    fixtureHostDir = FIXTURE_HOST_DIR,
    io: ioOverrides
  }: {
    image: string;
    prepare: () => Promise<string[]>;
    prepareBootAuth: () => Promise<BootAuth>;
    fixtureHostDir?: string;
    io?: Partial<typeof phaseIo>;
  }
): Promise<number> => {
  const io = { ...phaseIo, ...ioOverrides };
  const discovered = phases.map(phase => ({ ...phase, packages: discoverPackagesWithScript(phase.script) }));
  const known = discovered[0].packages;
  const unknown = opts.only?.filter(pkg => !known.includes(pkg)) ?? [];
  if (unknown.length > 0) {
    console.error(`--only names have no container suite: ${unknown.join(', ')}. Known: ${known.join(', ')}`);
    return 1;
  }

  // Specs use the host paths to write into the bind mounts and the container paths for in-container
  // cleanup. Create-project specs also use the writable scratch folder under the no-project mount.
  const testEnv: NodeJS.ProcessEnv = {
    ...process.env,
    CODE_BUILDER_URL,
    CB_FIXTURE_HOST_DIR: fixtureHostDir,
    CB_CONTAINER_NAME: CONTAINER_NAME,
    CB_FIXTURE_CONTAINER_DIR: FIXTURE_MOUNT_PATH,
    CB_NOPROJECT_HOST_DIR: NOPROJECT_FIXTURE_HOST_DIR,
    CB_NOPROJECT_CONTAINER_DIR: NOPROJECT_MOUNT_PATH,
    // WIREIT_CACHE=none disables cache replay, but Wireit still skips a locally fresh script.
    // Make its external input unique so each invocation exercises the workbench it just seeded.
    WIREIT_CACHE: 'none',
    CB_UNDER_TEST: randomUUID(),
    ...(opts.debug ? { PWDEBUG: '1' } : {}),
    // Wireit doesn't shell-quote forwarded arguments. Keep regexes with spaces or pipes in the env.
    ...(opts.grep ? { CB_GREP: opts.grep } : {})
  };

  const selected = discovered
    .map(({ packages, ...phase }) => ({
      ...phase,
      packages: packages.filter(pkg => {
        if (opts.only && !opts.only.includes(pkg)) {
          return false;
        }
        if (!opts.grep) {
          return true;
        }
        // A clean no-match exits successfully and prints a zero count with --pass-with-no-tests.
        const { output, failure } = io.listSuite({ pkg, phase, env: { ...testEnv, CB_PHASE: phase.name } });
        const total = output.match(/^Total: (\d+) tests? in \d+ files?$/m);
        if (failure || !total) {
          throw new Error(
            `Could not list ${pkg} [${phase.name}] (${phase.script}): ${failure ?? 'missing Playwright test count'}\n${output}`.trimEnd()
          );
        }
        if (total[1] === '0') {
          log(`Skipping ${phase.script} for ${pkg}: no test matches --grep ${opts.grep}`);
          return false;
        }
        return true;
      })
    }))
    .filter(phase => phase.packages.length > 0);
  if (selected.length === 0) {
    if (opts.grep) {
      console.error(`--grep ${opts.grep} matched no container test in any phase.`);
      return 1;
    }
    return 0;
  }

  const orgPhases = selected.filter(phase => phase.name !== 'no-org');
  const noOrgPhases = selected.filter(phase => phase.name === 'no-org');
  const [vsixPaths, bootAuth] = await Promise.all([prepare(), orgPhases.length > 0 ? prepareAuth() : undefined]);

  // Remove any workbench left by --no-teardown before resetting the fixture it can still write to.
  io.removeStaleContainer(CONTAINER_NAME);
  io.resetDxFixture(image, fixtureHostDir);
  const failed: { pkg: string; phase: Phase['name'] }[] = [];
  const runGroup = async (group: SelectedPhase[], auth?: BootAuth): Promise<void> => {
    const firstPhase = group[0];
    if (!firstPhase) {
      return;
    }
    log(`Starting container ${CONTAINER_NAME} for ${firstPhase.name}`);
    const handle = await io.boot({
      name: CONTAINER_NAME,
      imageRef: image,
      publishedPort: PUBLISHED_PORT,
      url: CODE_BUILDER_URL,
      ...(auth ? { bootEnv: auth.bootEnv } : {}),
      mounts: [
        { hostPath: fixtureHostDir, containerPath: FIXTURE_MOUNT_PATH },
        { hostPath: NOPROJECT_FIXTURE_HOST_DIR, containerPath: NOPROJECT_MOUNT_PATH },
        { hostPath: MULTIPACKAGE_FIXTURE_HOST_DIR, containerPath: MULTIPACKAGE_MOUNT_PATH }
      ]
    });
    let removeContainer = opts.teardown;
    const cleanup = (): void => {
      process.removeListener('exit', cleanup);
      if (removeContainer) {
        log(`Tearing down container ${handle.name}`);
        try {
          io.clearDxOrgState(handle, fixtureHostDir);
        } catch (error) {
          try {
            io.teardown(handle);
          } catch (teardownError) {
            console.error(`Could not remove ${handle.name}:`, teardownError);
          }
          throw error;
        }
        io.teardown(handle);
      } else {
        log(`Leaving ${handle.name} up (--no-teardown). Workbench: ${CODE_BUILDER_URL}`);
        console.log(`    Remove it later with: docker rm -f ${handle.name}`);
      }
    };
    const seed = (phase: Phase): void => {
      log(`Seeding workspace [${phase.name}]`);
      io.seed(handle, phase.fixturePath);
    };

    process.once('exit', cleanup);
    const previousFailures = failed.length;
    try {
      io.makeMountsWritable(handle);
      seed(firstPhase);
      const manifest = io.swap(handle, vsixPaths);
      const installedIds = new Set(manifest.entries.map(({ id }) => id));
      for (const phase of group) {
        if (phase !== firstPhase) {
          seed(phase);
        }
        const missing = phase.packages.filter(pkg => !installedIds.has(`${PUBLISHER_PREFIX}.${pkg}`));
        if (missing.length > 0) {
          throw new Error(`VSIX swap manifest is missing extensions for ${phase.name}: ${missing.join(', ')}`);
        }
        // Recheck bytes and runtime entries after every restart, before specs use the workbench.
        await io.restartAndVerify(handle, manifest);
        if (phase.name === 'dx-project') {
          // Extra orgs are used only by DX suites. A later restart wipes these logins.
          auth?.authExtraOrgs(handle.name);
        }

        // Run sequentially even after a suite fails. CB_PHASE keeps reports and results separate.
        for (const pkg of phase.packages) {
          log(`Specs [${phase.name}]: ${pkg}`);
          if (!io.runSuite({ pkg, phase, env: { ...testEnv, CB_PHASE: phase.name } })) {
            failed.push({ pkg, phase: phase.name });
          }
        }
      }
      if (failed.length > previousFailures) {
        const logs = io.recentLogs(handle);
        if (logs) {
          log(`Recent container logs [${firstPhase.name}]:\n${logs}`);
        }
      }
      // Restart reuses boot auth. The no-org group always gets a fresh container, even with --no-teardown.
      removeContainer ||= Boolean(auth && noOrgPhases.length > 0);
    } catch (error) {
      try {
        cleanup();
      } catch (cleanupError) {
        console.error(`Could not clean up ${handle.name}:`, cleanupError);
      }
      throw error;
    }
    cleanup();
  };

  try {
    await runGroup(orgPhases, bootAuth);
    await runGroup(noOrgPhases);
  } finally {
    if (failed.length > 0) {
      const suites = failed.map(({ pkg, phase }) => `${pkg} [${phase}]`).join(', ');
      log(`Container specs failed in ${failed.length} suite(s): ${suites}.`);
      for (const { pkg, phase } of failed) {
        console.log(`    HTML report [${phase}]: packages/${pkg}/playwright-report/${phase}/index.html`);
      }
    }
  }
  return failed.length > 0 ? 1 : 0;
};

const main = async (): Promise<number> => {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.runId && opts.releaseTag) {
    console.error('--run-id and --release-tag are mutually exclusive VSIX sources — pass only one.');
    return 2;
  }
  if (opts.image && opts.imageTag !== 'latest') {
    console.error('--image and --image-tag are mutually exclusive — --image is a full reference, tag included.');
    return 2;
  }
  const image = opts.image ?? `ghcr.io/forcedotcom/code-builder-images/workspace-manager/codebuilder:${opts.imageTag}`;
  return runCodeBuilderPhases(opts, {
    image,
    prepareBootAuth,
    prepare: async () => {
      preflight(opts);
      const vsixDir = mkdtempSync(join(tmpdir(), 'cb-e2e-vsix-'));
      process.once('exit', () => {
        // Setup operations run concurrently; kill any survivors if one fails or the run is stopped.
        for (const child of activeChildren) {
          child.kill('SIGKILL');
        }
        rmSync(vsixDir, { recursive: true, force: true });
      });

      const [vsixPaths] = await Promise.all([acquireVsix(opts, vsixDir), setUpImage(image, opts, vsixDir)]);
      return vsixPaths;
    }
  });
};

if (import.meta.main) {
  // Node's 'exit' event doesn't fire on default-disposition signals. Route them through cleanup.
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
  main()
    .then(rc => process.exit(rc))
    .catch(err => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
