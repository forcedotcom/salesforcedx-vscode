/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/*
 * Verify: the content + version gate. PURE assertion — no mutation, no memory, no `sf`. Given a
 * running container and the Manifest swap emitted, it proves each extension is installed exactly
 * once at the expected version AND that its bytes match (composite digest), closing the false-green
 * (ADR 0022): a swap that silently no-ops leaves a stale dir whose digest won't match, so it fails
 * loud instead of passing on a coincidental version match.
 *
 * Post-install content lives in a loose override tree in the container; we `docker cp` each dir out
 * to the host and recompute with the SAME digest core swap used pre-install (portability over speed —
 * no dependency on in-container hashing tools).
 */

import type { Manifest } from './manifest';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeExtensionDigest } from './digest';
import { assertSafeShellSegment, defaultRunner, type CommandRunner } from './runner';

/** Where the CB image stores extension override sources (swap writes here). */
export const OVERRIDES_DIR = '/base/extension-overrides';

/*
 * The runtime extensions dir code-server actually LOADS from. start.sh re-links each override here
 * on restart. Verify checks this too: swap writing correct bytes into OVERRIDES_DIR is necessary but
 * not sufficient — if the restart-time re-link fails (the equal/lower-version case swap's symlink
 * wipe exists to enable), the override dir is pristine yet the host loads stale/no code. The
 * runtime entry must resolve to the verified override. Kept in sync with swap's wipe target.
 */
export const RUNTIME_EXT_DIR = '/home/codebuilder/.local/share/code-server/extensions';

export type VerifyOptions = {
  /** Command runner (injectable for tests). Defaults to real docker via execFileSync. */
  runner?: CommandRunner;
  /** Host dir to copy override trees into for hashing. Defaults to an OS temp dir. */
  workDir?: string;
};

/** One extension's gate result — pass, or a specific loud reason. */
export type VerifyEntryResult = {
  id: string;
  version: string;
  ok: boolean;
  /** Human-readable failure reason when `ok` is false; undefined when it passed. */
  reason?: string;
};

export type VerifyResult = {
  ok: boolean;
  entries: VerifyEntryResult[];
};

/*
 * An extension id is "<publisher>.<name>": publisher and name are npm-style, so only letters,
 * digits, dots, underscores and dashes are legitimate. `id` is interpolated into the `bash -c`
 * glob below, so validate it with the SAME shared guard swap uses before it builds its own
 * `bash -c` strings — one definition of "safe shell segment" so the two sides can never diverge.
 */
const assertSafeId = (id: string): void => {
  assertSafeShellSegment(id, 'extension id');
};

/*
 * List entries matching "<baseDir>/<id>-<version>" for an id. Versions start with a digit, so
 * anchoring on "-[0-9]" stops a shorter id (…-org) prefix-matching a longer sibling (…-org-browser).
 * `id` is charset-validated (assertSafeId) before it reaches the shell string. Used for BOTH the
 * override source dir and the runtime symlink dir. `bash -c`, NOT `-lc`: a login shell sources
 * profiles that may print a banner to stdout, which would be parsed as an extra match.
 */
const listExtensionEntries = (runner: CommandRunner, container: string, baseDir: string, id: string): string[] => {
  assertSafeId(id);
  return runner('docker', ['exec', container, 'bash', '-c', `ls -d ${baseDir}/${id}-[0-9]* 2>/dev/null || true`])
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
};

const digestsMatch = (
  expected: { pkgJsonDigest: string; bundleDigest: string | null },
  actual: { pkgJsonDigest: string; bundleDigest: string | null }
): boolean => expected.pkgJsonDigest === actual.pkgJsonDigest && expected.bundleDigest === actual.bundleDigest;

/*
 * Verify the container against the manifest. Copies each override dir out to a host work dir, recomputes
 * the composite digest, and asserts exactly-one-dir + version + digest per entry. Returns a structured
 * result; callers decide how loud to be (assertVerified below throws for the CI gate).
 */
export const verifyExtensions = (container: string, manifest: Manifest, options: VerifyOptions = {}): VerifyResult => {
  const runner = options.runner ?? defaultRunner;

  /*
   * An empty manifest must NOT pass. `entries.every(...)` is vacuously true on [], so without this
   * guard a gate over zero extensions would report "all present" — exactly the swap-silently-no-ops
   * false-green this utility exists to close (a bug in swap that emits no entries would go green).
   */
  if (manifest.entries.length === 0) {
    return {
      ok: false,
      entries: [
        {
          id: '(none)',
          version: '',
          ok: false,
          reason: 'manifest has no entries — nothing to verify (swap likely emitted an empty manifest)'
        }
      ]
    };
  }

  const workDir = options.workDir ?? mkdtempSync(join(tmpdir(), 'cb-verify-'));
  const ownWorkDir = options.workDir === undefined;

  const entries: VerifyEntryResult[] = [];
  try {
    for (const entry of manifest.entries) {
      const { id, version } = entry;
      let dirs: string[];
      try {
        dirs = listExtensionEntries(runner, container, OVERRIDES_DIR, id);
      } catch (err) {
        // Unsafe id (assertSafeId) or a listing failure — a structured per-entry failure, consistent
        // with the other modes, rather than an exception that skips the remaining entries.
        entries.push({ id, version, ok: false, reason: (err as Error).message });
        continue;
      }
      if (dirs.length !== 1) {
        entries.push({
          id,
          version,
          ok: false,
          reason: `expected exactly 1 override dir, found ${dirs.length}${dirs.length > 0 ? `: ${dirs.join(' ')}` : ''}`
        });
        continue;
      }

      /*
       * Enforce the version explicitly. The glob `<id>-[0-9]*` is version-agnostic, so the single
       * matched dir could be a different version than the manifest expects (e.g. the swap left a
       * 67.0.0 dir but the manifest wants 67.4.0). The dir name is "<id>-<version>"; require its
       * version segment to equal the expected one, so this is a true version gate — not merely
       * transitive through the package.json digest.
       */
      const dirBasename = dirs[0].slice(dirs[0].lastIndexOf('/') + 1);
      if (dirBasename !== `${id}-${version}`) {
        entries.push({
          id,
          version,
          ok: false,
          reason: `installed dir "${dirBasename}" does not match expected version — wanted ${id}-${version}`
        });
        continue;
      }

      // Copy the installed override tree out to the host and recompute the digest there. The cp is
      // inside the try so a mid-run failure (dir vanished after the ls — TOCTOU — or the container
      // died) becomes a structured per-entry failure, not an exception that skips the rest.
      const dest = join(workDir, `${id}-${version}`);
      let actual;
      try {
        runner('docker', ['cp', `${container}:${dirs[0]}/.`, dest]);
        actual = computeExtensionDigest(dest);
      } catch (err) {
        entries.push({
          id,
          version,
          ok: false,
          reason: `could not read installed extension: ${(err as Error).message}`
        });
        continue;
      }

      if (!digestsMatch(entry, actual)) {
        entries.push({
          id,
          version,
          ok: false,
          reason:
            'content digest mismatch — the swap did not take (stale/wrong bytes installed). ' +
            `expected pkgJson=${entry.pkgJsonDigest.slice(0, 12)} bundle=${entry.bundleDigest?.slice(0, 12) ?? 'null'}; ` +
            `got pkgJson=${actual.pkgJsonDigest.slice(0, 12)} bundle=${actual.bundleDigest?.slice(0, 12) ?? 'null'}`
        });
        continue;
      }

      /*
       * Correct bytes are in the override SOURCE dir — but the host loads from the RUNTIME dir, which
       * start.sh re-links on restart only when the override is strictly-newer than the wiped symlink.
       * Require the exact id-version to resolve to the hashed override. A stale directory or a
       * symlink pointing elsewhere can have the right name and still serve different bytes.
       */
      let runtime: string[];
      try {
        runtime = listExtensionEntries(runner, container, RUNTIME_EXT_DIR, id);
      } catch (err) {
        entries.push({ id, version, ok: false, reason: (err as Error).message });
        continue;
      }
      const runtimeMatch = runtime.find(p => p.slice(p.lastIndexOf('/') + 1) === `${id}-${version}`);
      if (!runtimeMatch) {
        const found = runtime.length > 0 ? ` (found: ${runtime.join(' ')})` : '';
        entries.push({
          id,
          version,
          ok: false,
          reason: `override bytes are correct but no runtime entry ${id}-${version} under ${RUNTIME_EXT_DIR} — the restart re-link did not take (or verify ran before restart), so the host is not loading this version${found}`
        });
        continue;
      }

      try {
        const [runtimePath, overridePath] = runner('docker', [
          'exec',
          container,
          'realpath',
          '-e',
          '--',
          runtimeMatch,
          dirs[0]
        ])
          .trim()
          .split('\n');
        if (!runtimePath || runtimePath !== overridePath) {
          entries.push({
            id,
            version,
            ok: false,
            reason: `runtime entry ${runtimeMatch} does not resolve to verified override ${dirs[0]} (resolved to ${runtimePath || 'nothing'})`
          });
          continue;
        }
      } catch (err) {
        entries.push({
          id,
          version,
          ok: false,
          reason: `could not resolve runtime entry ${runtimeMatch} and override ${dirs[0]}: ${(err as Error).message}`
        });
        continue;
      }

      entries.push({ id, version, ok: true });
    }
  } finally {
    if (ownWorkDir) {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  return { ok: entries.every(e => e.ok), entries };
};

/*
 * CI gate wrapper: run verifyExtensions and throw loud on any failure. A mismatch means the swap
 * didn't take, not a test bug — the message says so, so it isn't misread as a spec failure.
 */
export const assertVerified = (container: string, manifest: Manifest, options: VerifyOptions = {}): void => {
  const result = verifyExtensions(container, manifest, options);
  for (const e of result.entries) {
    Console.log(e.ok ? `OK   ${e.id}@${e.version}` : `FAIL ${e.id}@${e.version}: ${e.reason}`).pipe(Effect.runSync);
  }
  if (!result.ok) {
    throw new Error(
      'Code Builder extension gate failed — container is running wrong/mixed/stale versions (the swap did not take).'
    );
  }

  Console.log('==> Gate passed: all extensions present exactly once at the expected version and bytes.').pipe(
    Effect.runSync
  );
};
