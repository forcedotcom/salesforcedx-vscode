/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  computeExtensionDigest,
  resolveEntrypoint,
  resolveExtensionRoot,
  UnresolvableEntrypointError
} from '../../../src/codeBuilder/digest';

/** Build an extension dir on disk. `layout: 'nested'` puts files under extension/ (raw .vsix shape). */
const makeExtension = (opts: {
  pkg: Record<string, unknown>;
  bundle?: { path: string; content: string };
  layout?: 'flat' | 'nested';
}): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cb-digest-test-'));
  const root = opts.layout === 'nested' ? join(dir, 'extension') : dir;
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify(opts.pkg));
  if (opts.bundle) {
    const bundlePath = join(root, opts.bundle.path);
    mkdirSync(join(bundlePath, '..'), { recursive: true });
    writeFileSync(bundlePath, opts.bundle.content);
  }
  return dir;
};

describe('digest', () => {
  const dirs: string[] = [];
  const track = (d: string): string => {
    dirs.push(d);
    return d;
  };
  afterAll(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })));

  describe('resolveExtensionRoot', () => {
    it('returns the dir itself when package.json is at the root (installed override shape)', async () => {
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0' } }));
      expect(await resolveExtensionRoot(d)).toBe(d);
    });

    it('descends into extension/ when package.json is nested (raw .vsix shape)', async () => {
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0' }, layout: 'nested' }));
      expect(await resolveExtensionRoot(d)).toBe(join(d, 'extension'));
    });

    it('throws when no package.json is found', async () => {
      const d = track(mkdtempSync(join(tmpdir(), 'cb-empty-')));
      await expect(resolveExtensionRoot(d)).rejects.toThrow(/no package.json/);
    });
  });

  describe('resolveEntrypoint strictness', () => {
    it('returns null when main is absent (declarative extension)', async () => {
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0' } }));
      expect(await resolveEntrypoint(d)).toBeNull();
    });

    it('returns null when main is empty string', async () => {
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0', main: '' } }));
      expect(await resolveEntrypoint(d)).toBeNull();
    });

    it('resolves main to an absolute file path when it exists', async () => {
      const d = track(
        makeExtension({
          pkg: { name: 'x', version: '1.0.0', main: './dist/index.js' },
          bundle: { path: 'dist/index.js', content: 'code' }
        })
      );
      expect(await resolveEntrypoint(d)).toBe(join(d, 'dist/index.js'));
    });

    it('throws UnresolvableEntrypointError when main is declared but missing (broken build/swap)', async () => {
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0', main: './dist/index.js' } }));
      await expect(resolveEntrypoint(d)).rejects.toThrow(UnresolvableEntrypointError);
    });

    it('ignores browser and keys off main only (CB runs the desktop build)', async () => {
      const d = track(
        makeExtension({
          pkg: { name: 'x', version: '1.0.0', main: './dist/node.js', browser: './dist/web.js' },
          bundle: { path: 'dist/node.js', content: 'node-code' }
        })
      );
      expect(await resolveEntrypoint(d)).toBe(join(d, 'dist/node.js'));
    });

    it('throws when main uses `..` to escape the extension root', async () => {
      // A traversing main would hash bytes outside the extension and could reconcile differently
      // across the swap/verify temp dirs — reject it rather than silently hash the wrong file.
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0', main: '../../../etc/hosts' } }));
      await expect(resolveEntrypoint(d)).rejects.toThrow(UnresolvableEntrypointError);
    });

    it('throws when main is an absolute path outside the root', async () => {
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0', main: '/etc/hosts' } }));
      await expect(resolveEntrypoint(d)).rejects.toThrow(UnresolvableEntrypointError);
    });
  });

  describe('computeExtensionDigest', () => {
    it('produces both digests when a bundle exists', async () => {
      const d = track(
        makeExtension({
          pkg: { name: 'x', version: '1.0.0', main: 'main.js' },
          bundle: { path: 'main.js', content: 'abc' }
        })
      );
      const digest = await computeExtensionDigest(d);
      expect(digest.pkgJsonDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(digest.bundleDigest).toMatch(/^[0-9a-f]{64}$/);
    });

    it('produces a null bundleDigest for a declarative extension', async () => {
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0' } }));
      expect((await computeExtensionDigest(d)).bundleDigest).toBeNull();
    });

    it('changes bundleDigest when only the bundle bytes change (the false-green catch)', async () => {
      const a = track(
        makeExtension({ pkg: { name: 'x', version: '1.0.0', main: 'm.js' }, bundle: { path: 'm.js', content: 'v1' } })
      );
      const b = track(
        makeExtension({ pkg: { name: 'x', version: '1.0.0', main: 'm.js' }, bundle: { path: 'm.js', content: 'v2' } })
      );
      const da = await computeExtensionDigest(a);
      const db = await computeExtensionDigest(b);
      expect(da.pkgJsonDigest).toBe(db.pkgJsonDigest); // identical package.json
      expect(da.bundleDigest).not.toBe(db.bundleDigest); // different bundle → caught
    });

    it('is stable across the nested (.vsix) and flat (installed) layouts', async () => {
      const flat = track(
        makeExtension({ pkg: { name: 'x', version: '1.0.0', main: 'm.js' }, bundle: { path: 'm.js', content: 'same' } })
      );
      const nested = track(
        makeExtension({
          pkg: { name: 'x', version: '1.0.0', main: 'm.js' },
          bundle: { path: 'm.js', content: 'same' },
          layout: 'nested'
        })
      );
      expect(await computeExtensionDigest(flat)).toEqual(await computeExtensionDigest(nested));
    });
  });

  /** Write raw package.json bytes verbatim (bypasses makeExtension's JSON.stringify) to model install-time rewrites. */
  const makeExtensionRaw = (packageJsonRaw: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'cb-digest-raw-'));
    writeFileSync(join(dir, 'package.json'), packageJsonRaw);
    return dir;
  };

  describe('canonical package.json digest (install-invariance)', () => {
    it('is identical despite key reordering + whitespace/indentation differences', async () => {
      const swapSide = track(makeExtensionRaw('{"name":"x","version":"1.0.0"}'));
      const verifySide = track(makeExtensionRaw('{\n  "version": "1.0.0",\n  "name": "x"\n}\n'));
      expect((await computeExtensionDigest(swapSide)).pkgJsonDigest).toBe(
        (await computeExtensionDigest(verifySide)).pkgJsonDigest
      );
    });

    it('ignores an install-injected __metadata block', async () => {
      const swapSide = track(makeExtensionRaw('{"name":"x","version":"1.0.0"}'));
      const installed = track(
        makeExtensionRaw('{"name":"x","version":"1.0.0","__metadata":{"installedTimestamp":123,"id":"abc"}}')
      );
      expect((await computeExtensionDigest(swapSide)).pkgJsonDigest).toBe(
        (await computeExtensionDigest(installed)).pkgJsonDigest
      );
    });

    it('strips __metadata only at the ROOT — a nested key named __metadata is meaningful content', async () => {
      const withoutNested = track(makeExtensionRaw('{"name":"x","version":"1.0.0","contributes":{"foo":1}}'));
      const withNested = track(
        makeExtensionRaw('{"name":"x","version":"1.0.0","contributes":{"foo":1,"__metadata":"user-data"}}')
      );
      // A legitimately-named nested __metadata must NOT be filtered, so it changes the digest.
      expect((await computeExtensionDigest(withoutNested)).pkgJsonDigest).not.toBe(
        (await computeExtensionDigest(withNested)).pkgJsonDigest
      );
    });

    it('still differs when the meaningful content (version) changes', async () => {
      const a = track(makeExtensionRaw('{"name":"x","version":"1.0.0"}'));
      const b = track(makeExtensionRaw('{"name":"x","version":"1.0.1"}'));
      expect((await computeExtensionDigest(a)).pkgJsonDigest).not.toBe((await computeExtensionDigest(b)).pkgJsonDigest);
    });
  });

  describe('symlink escape', () => {
    it('throws when main is an in-root symlink pointing outside the extension root', async () => {
      const outside = track(mkdtempSync(join(tmpdir(), 'cb-outside-')));
      writeFileSync(join(outside, 'secret.js'), 'foreign-bytes');
      const d = track(makeExtension({ pkg: { name: 'x', version: '1.0.0', main: 'link.js' } }));
      // link.js lives inside the root (passes the string containment check) but resolves outside it.
      symlinkSync(join(outside, 'secret.js'), join(d, 'link.js'));
      await expect(resolveEntrypoint(d)).rejects.toThrow(UnresolvableEntrypointError);
    });
  });
});
