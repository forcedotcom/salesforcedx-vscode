/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeExtensionDigest } from '../../../src/codeBuilder/digest';
import { makeManifest } from '../../../src/codeBuilder/manifest';
import type { CommandRunner } from '../../../src/codeBuilder/runner';
import { OVERRIDES_DIR, RUNTIME_EXT_DIR, verifyExtensions } from '../../../src/codeBuilder/verify';

/** Make a real extension tree on disk (the "installed" bytes the fake `docker cp` will hand back). */
const makeExtensionTree = (pkg: Record<string, unknown>, bundle?: { path: string; content: string }): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cb-verify-src-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  if (bundle) {
    writeFileSync(join(dir, bundle.path), bundle.content);
  }
  return dir;
};

/*
 * Fake runner: answers `ls -d …` with the configured override dirs for each id, and on `docker cp
 * <c>:<src>/. <dest>` copies the mapped source tree into <dest> so computeExtensionDigest has real
 * bytes. Records every argv for assertions.
 */
const basename = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

const makeFakeRunner = (opts: {
  dirsById: Record<string, string[]>; // id → container OVERRIDE dir paths the ls returns
  treeByContainerDir: Record<string, string>; // container dir path → host source tree to copy out
  // id → RUNTIME symlink entries the ls returns. Omit for the healthy default: the same basenames
  // as the override dirs, rebased under RUNTIME_EXT_DIR (i.e. start.sh re-linked them successfully).
  runtimeById?: Record<string, string[]>;
  runtimeTarget?: string;
}): { runner: CommandRunner; calls: string[][] } => {
  const calls: string[][] = [];
  const runner: CommandRunner = (file, args) => {
    calls.push([file, ...args]);
    if (args[0] === 'exec' && args[2] === 'realpath') {
      const [runtime, override] = args.slice(5);
      return `${opts.runtimeTarget ?? runtime.replace(RUNTIME_EXT_DIR, OVERRIDES_DIR)}\n${override}\n`;
    }
    const script = args.at(-1);
    if (args[0] === 'exec' && typeof script === 'string' && script.includes('ls -d')) {
      const runtimeId = Object.keys(opts.dirsById).find(k => script.includes(`${RUNTIME_EXT_DIR}/${k}-[0-9]`));
      if (runtimeId) {
        const explicit = opts.runtimeById?.[runtimeId];
        if (explicit) return explicit.join('\n');
        // healthy default: relink succeeded → runtime entry per override dir
        return opts.dirsById[runtimeId].map(d => `${RUNTIME_EXT_DIR}/${basename(d)}`).join('\n');
      }
      const id = Object.keys(opts.dirsById).find(k => script.includes(`${OVERRIDES_DIR}/${k}-[0-9]`));
      return id ? opts.dirsById[id].join('\n') : '';
    }
    if (args[0] === 'cp') {
      const srcSpec = args[1]; // "<container>:<dir>/."
      const dest = args[2];
      const containerDir = srcSpec.slice(srcSpec.indexOf(':') + 1).replace(/\/\.$/, '');
      const srcTree = opts.treeByContainerDir[containerDir];
      mkdirSync(dest, { recursive: true });
      cpSync(srcTree, dest, { recursive: true });
      return '';
    }
    return '';
  };
  return { runner, calls };
};

/*
 * A runner that actually models the container filesystem + the `ls -d <prefix>-[0-9]*` glob, so the
 * "-[0-9] anchor stops a prefix id matching a longer sibling" claim is exercised for real (not just a
 * preconfigured dir list). Parses the glob out of the bash script instead of trusting the caller.
 */
const makeGlobRunner =
  (fsDirs: string[]): CommandRunner =>
  (file, args) => {
    const script = args.at(-1);
    if (args[0] === 'exec' && typeof script === 'string' && script.includes('ls -d')) {
      // Extract "<OVERRIDES_DIR>/<id>-[0-9]*" and translate the shell glob to a regex.
      const m = script.match(/ls -d (\S+)-\[0-9\]\*/);
      if (!m) return '';
      const prefix = m[1]; // e.g. /base/extension-overrides/salesforce.foo
      const re = new RegExp(`^${prefix.replaceAll('.', '\\.')}-[0-9].*$`);
      return fsDirs.filter(d => re.test(d)).join('\n');
    }
    return '';
  };

describe('verifyExtensions', () => {
  const cleanup: string[] = [];
  const track = (d: string): string => {
    cleanup.push(d);
    return d;
  };
  afterAll(() => cleanup.forEach(d => rmSync(d, { recursive: true, force: true })));

  const CONTAINER = 'cb-test';
  const CORE_ID = 'salesforce.salesforcedx-vscode-core';
  const CORE_DIR = `${OVERRIDES_DIR}/${CORE_ID}-67.4.0`;

  it('passes when the installed bytes match the manifest digest', () => {
    const tree = track(
      makeExtensionTree(
        { name: 'salesforcedx-vscode-core', version: '67.4.0', main: 'm.js' },
        { path: 'm.js', content: 'v1' }
      )
    );
    const digest = computeExtensionDigest(tree);
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', ...digest }]);
    const { runner } = makeFakeRunner({
      dirsById: { [CORE_ID]: [CORE_DIR] },
      treeByContainerDir: { [CORE_DIR]: tree }
    });

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(true);
    expect(result.entries[0]).toMatchObject({ id: CORE_ID, ok: true });
  });

  it('issues the correct docker cp argv (seam correctness)', () => {
    const tree = track(makeExtensionTree({ name: 'c', version: '67.4.0' }));
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', ...computeExtensionDigest(tree) }]);
    const { runner, calls } = makeFakeRunner({
      dirsById: { [CORE_ID]: [CORE_DIR] },
      treeByContainerDir: { [CORE_DIR]: tree }
    });

    verifyExtensions(CONTAINER, manifest, { runner });
    const cp = calls.find(c => c[1] === 'cp');
    expect(cp?.slice(0, 3)).toEqual(['docker', 'cp', `${CONTAINER}:${CORE_DIR}/.`]);
  });

  it('fails loud when a stale dir yields a digest mismatch (the false-green)', () => {
    const installed = track(
      makeExtensionTree({ name: 'c', version: '67.4.0', main: 'm.js' }, { path: 'm.js', content: 'STALE' })
    );
    const intended = track(
      makeExtensionTree({ name: 'c', version: '67.4.0', main: 'm.js' }, { path: 'm.js', content: 'FRESH' })
    );
    // Manifest carries the intended (fresh) digest; the container hands back stale bytes.
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', ...computeExtensionDigest(intended) }]);
    const { runner } = makeFakeRunner({
      dirsById: { [CORE_ID]: [CORE_DIR] },
      treeByContainerDir: { [CORE_DIR]: installed }
    });

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(false);
    expect(result.entries[0].reason).toMatch(/digest mismatch/);
  });

  it('fails when the override bytes are correct but the runtime relink is missing (restart did not take)', () => {
    const tree = track(
      makeExtensionTree(
        { name: 'salesforcedx-vscode-core', version: '67.4.0', main: 'm.js' },
        { path: 'm.js', content: 'v1' }
      )
    );
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', ...computeExtensionDigest(tree) }]);
    // Override dir is pristine + digest matches, but start.sh never re-linked the runtime symlink.
    const { runner } = makeFakeRunner({
      dirsById: { [CORE_ID]: [CORE_DIR] },
      treeByContainerDir: { [CORE_DIR]: tree },
      runtimeById: { [CORE_ID]: [] }
    });

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(false);
    expect(result.entries[0].reason).toMatch(/no runtime entry .* the restart re-link did not take/);
  });

  it('passes when both the override bytes AND the runtime relink are present', () => {
    const tree = track(
      makeExtensionTree(
        { name: 'salesforcedx-vscode-core', version: '67.4.0', main: 'm.js' },
        { path: 'm.js', content: 'v1' }
      )
    );
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', ...computeExtensionDigest(tree) }]);
    const { runner, calls } = makeFakeRunner({
      dirsById: { [CORE_ID]: [CORE_DIR] },
      treeByContainerDir: { [CORE_DIR]: tree }
    });

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(true);
    // It actually queried the runtime dir (not just the override dir).
    expect(calls.some(c => (c.at(-1) as string)?.includes(RUNTIME_EXT_DIR))).toBe(true);
  });

  it.each([`${RUNTIME_EXT_DIR}/${basename(CORE_DIR)}`, `/base/extensions/${basename(CORE_DIR)}`])(
    'rejects a matching runtime basename that resolves to %s instead of the verified override',
    runtimeTarget => {
      const tree = track(makeExtensionTree({ name: 'c', version: '67.4.0' }));
      const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', ...computeExtensionDigest(tree) }]);
      const { runner } = makeFakeRunner({
        dirsById: { [CORE_ID]: [CORE_DIR] },
        treeByContainerDir: { [CORE_DIR]: tree },
        runtimeTarget
      });

      const result = verifyExtensions(CONTAINER, manifest, { runner });
      expect(result.ok).toBe(false);
      expect(result.entries[0].reason).toContain(`does not resolve to verified override ${CORE_DIR}`);
    }
  );

  it('fails when there is no override dir (swap did not install)', () => {
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', pkgJsonDigest: 'x', bundleDigest: null }]);
    const { runner } = makeFakeRunner({ dirsById: { [CORE_ID]: [] }, treeByContainerDir: {} });

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(false);
    expect(result.entries[0].reason).toMatch(/expected exactly 1 override dir, found 0/);
  });

  it('fails when a leftover second dir is present (duplicate)', () => {
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', pkgJsonDigest: 'x', bundleDigest: null }]);
    const { runner } = makeFakeRunner({
      dirsById: { [CORE_ID]: [CORE_DIR, `${OVERRIDES_DIR}/${CORE_ID}-67.0.0`] },
      treeByContainerDir: {}
    });

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(false);
    expect(result.entries[0].reason).toMatch(/found 2/);
  });

  // A single dir of the WRONG version must fail — the glob is version-agnostic, so version is gated explicitly.
  it('fails when the only installed dir is a different version than the manifest', () => {
    const tree = track(
      makeExtensionTree({ name: 'c', version: '67.0.0', main: 'm.js' }, { path: 'm.js', content: 'old' })
    );
    const WRONG_DIR = `${OVERRIDES_DIR}/${CORE_ID}-67.0.0`; // installed 67.0.0…
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', ...computeExtensionDigest(tree) }]); // …manifest wants 67.4.0
    const { runner } = makeFakeRunner({
      dirsById: { [CORE_ID]: [WRONG_DIR] },
      treeByContainerDir: { [WRONG_DIR]: tree }
    });

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(false);
    expect(result.entries[0].reason).toMatch(/does not match expected version/);
  });

  // An EMPTY manifest must not pass — every([]) is vacuously true, which would be the false-green.
  it('fails loud on an empty manifest (does not pass vacuously)', () => {
    const manifest = makeManifest([]);
    const { runner } = makeFakeRunner({ dirsById: {}, treeByContainerDir: {} });

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(false);
    expect(result.entries[0].reason).toMatch(/no entries/);
  });

  // The container hands back a docker-cp failure (dir vanished / container died) mid-run.
  it('records a structured failure (not a throw) when docker cp fails', () => {
    const manifest = makeManifest([{ id: CORE_ID, version: '67.4.0', pkgJsonDigest: 'x', bundleDigest: null }]);
    const runner: CommandRunner = (file, args) => {
      if (args[0] === 'exec') return CORE_DIR;
      if (args[0] === 'cp') throw new Error('No such container:path');
      return '';
    };

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(false);
    expect(result.entries[0].reason).toMatch(/could not read installed extension/);
  });

  // An id with shell/glob metacharacters must be rejected before it reaches the bash -lc string.
  it('rejects an unsafe extension id before building the shell command', () => {
    const manifest = makeManifest([
      { id: 'salesforce.foo; rm -rf /', version: '1.0.0', pkgJsonDigest: 'x', bundleDigest: null }
    ]);
    const seen: string[][] = [];
    const runner: CommandRunner = (file, args) => {
      seen.push([file, ...args]);
      return '';
    };

    const result = verifyExtensions(CONTAINER, manifest, { runner });
    expect(result.ok).toBe(false);
    expect(result.entries[0].reason).toMatch(/unsafe extension id/);
    // Never reached the runner (no command was built from the tainted id).
    expect(seen).toHaveLength(0);
  });

  /*
   * The core anti-substring-match claim, exercised against a REAL glob (makeGlobRunner), not a
   * preconfigured list: `<id>-[0-9]*` for a shorter id must not match a longer sibling. A regression
   * that widened the glob to `<id>-*` would make this fail.
   */
  describe('glob match isolation (-[0-9] anchor)', () => {
    const ORG = 'salesforce.salesforcedx-vscode-org';
    const BROWSER = 'salesforce.salesforcedx-vscode-org-browser';
    // Both installed, in one container fs.
    const fsDirs = [`${OVERRIDES_DIR}/${ORG}-67.4.0`, `${OVERRIDES_DIR}/${BROWSER}-67.4.0`];

    it('does not match a longer sibling id (org vs org-browser)', () => {
      // org-browser's char after "org-" is "b", not a digit, so org-[0-9]* must see exactly its own dir.
      const manifest = makeManifest([{ id: ORG, version: '67.4.0', pkgJsonDigest: 'x', bundleDigest: null }]);
      const result = verifyExtensions(CONTAINER, manifest, { runner: makeGlobRunner(fsDirs) });
      // It finds exactly one dir (not two), so it proceeds to the digest step — the failure here is the
      // stub digest 'x', NOT a "found 2" duplicate. That distinction is the whole point.
      expect(result.entries[0].reason).not.toMatch(/found 2/);
    });

    it('DOES flag a genuine duplicate where a digit follows the boundary', () => {
      // foo vs foo-2 both start "foo-<digit>", so foo-[0-9]* legitimately matches both → duplicate.
      const dirs = [`${OVERRIDES_DIR}/salesforce.foo-1.0.0`, `${OVERRIDES_DIR}/salesforce.foo-2-1.0.0`];
      const manifest = makeManifest([
        { id: 'salesforce.foo', version: '1.0.0', pkgJsonDigest: 'x', bundleDigest: null }
      ]);
      const result = verifyExtensions(CONTAINER, manifest, { runner: makeGlobRunner(dirs) });
      expect(result.entries[0].reason).toMatch(/found 2/);
    });
  });
});
