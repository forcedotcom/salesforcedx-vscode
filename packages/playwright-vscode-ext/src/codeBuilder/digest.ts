/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/*
 * Composite content digest for a Code Builder extension override.
 *
 * The false-green problem (ADR 0022): the version gate compared installed *semver*, not bytes, so a
 * swap that silently no-ops still passed when an unreleased build shared a version with the baked
 * copy. The fix is a content digest computed identically on both sides of the unpack:
 *   - swap side  — extracts the .vsix host-side, digests it, records it in the Manifest
 *   - verify side — docker-cp's the installed override dir back out, recomputes, compares
 * Because a .vsix is a zip but the installed override is a loose tree, the digest is defined over
 * content that *survives unpacking*: the extension's package.json and its `main` bundle file.
 *
 * Composite = cheap gate (package.json) + byte-level catch (the shipped bundle). package.json alone
 * misses a bundle-only change; the bundle digest catches it.
 */

import { isNull } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { createHash } from 'node:crypto';
import { fileSystem, path, runFileSystem } from '../utils/platform';

const { join, resolve, sep } = path;

/** The two-part content digest of one extension. `bundleDigest` is null for a declarative extension (no `main`). */
export type ExtensionDigest = {
  /** sha256 of the extension's package.json bytes. */
  pkgJsonDigest: string;
  /** sha256 of the `main` bundle file bytes, or null when the extension declares no `main`. */
  bundleDigest: string | null;
};

/** Thrown when an extension declares a `main` that does not resolve to a file — a real broken build/swap. */
export class UnresolvableEntrypointError extends Schema.TaggedError<UnresolvableEntrypointError>()(
  'UnresolvableEntrypointError',
  { extensionRoot: Schema.String, main: Schema.String, message: Schema.String }
) {
  constructor(extensionRoot: string, main: string) {
    super({
      extensionRoot,
      main,
      message: `package.json "main" (${main}) does not resolve to a file under ${extensionRoot}`
    });
  }
}

const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

/*
 * Digest package.json by its CANONICAL content, not raw bytes. The swap side hashes bytes unzipped
 * from the .vsix; the verify side hashes bytes docker-cp'd from the installed override dir — and the
 * CB install path can legitimately rewrite the file (re-serialize JSON, normalize EOLs, inject a
 * `__metadata` block). Hashing raw bytes would then mismatch on every run (permanent false-RED). So
 * parse → drop install-injected keys → stably re-stringify, giving a byte-identical digest across
 * both sides whenever the *meaningful* content is the same. A genuine version/content change still
 * changes the canonical form, so the gate keeps its teeth.
 */
const INSTALL_INJECTED_KEYS = new Set(['__metadata']);
// Stable, key-sorted stringify. Does NOT filter keys — filtering happens ONCE at the top level
// (below), because install-injected keys like `__metadata` are added to the package.json ROOT; a
// legitimately-named nested key (e.g. `{ contributes: { __metadata: … } }`) must be preserved or the
// swap-side and verify-side digests would still agree but over the wrong content.
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const entries = Object.keys(obj)
    .toSorted()
    .map(k => `${JSON.stringify(k)}:${stableStringify(obj[k])}`);
  return `{${entries.join(',')}}`;
};
const canonicalPackageJson = (raw: string): string => {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  // Drop install-injected keys at the ROOT only, then stably stringify the rest.
  const rootFiltered = Object.fromEntries(Object.entries(parsed).filter(([k]) => !INSTALL_INJECTED_KEYS.has(k)));
  return stableStringify(rootFiltered);
};

/*
 * Locate the directory that holds package.json directly. A raw .vsix unzip nests everything under
 * `extension/`; the CB image's installed override dir (`/base/extension-overrides/<id>-<ver>/`) has
 * package.json at its root. Accept either so the same digest runs on both sides of the swap.
 */
export const resolveExtensionRoot = async (dir: string): Promise<string> => {
  if (await fileSystem.exists(join(dir, 'package.json')).pipe(runFileSystem)) {
    return dir;
  }
  const nested = join(dir, 'extension');
  if (await fileSystem.exists(join(nested, 'package.json')).pipe(runFileSystem)) {
    return nested;
  }
  throw new Error(`no package.json found in ${dir} or ${nested} — not an extracted extension`);
};

/*
 * Resolve the shipped bundle entry file from package.json `main`.
 *
 * Policy (ADR 0022, plan §4.3):
 *   - missing `main`            → valid: declarative extension, no bundle to digest → null
 *   - `main` present, resolves  → absolute path to the bundle file, inside the extension root
 *   - `main` present, missing   → throw (strict): a declared entrypoint that isn't there is a real
 *                                  broken build/swap, never a silent pass
 *   - `main` escapes the root    → throw: an absolute path or one with `..` that resolves outside the
 *                                  extension would hash unrelated bytes and could reconcile
 *                                  differently on the swap vs verify side (different parent temp dirs)
 * `browser` is ignored on purpose — CB runs the desktop/node build (ADR 0022, plan C2).
 */
/*
 * Resolve + validate the entrypoint from an already-parsed `main`. Split out so callers that have
 * already read package.json (computeExtensionDigest, swap) don't re-read it just to get `main`.
 */
const resolveEntrypointFromMain = async (extensionRoot: string, main: string | undefined): Promise<string | null> => {
  if (main === undefined || main === '') {
    return null;
  }
  const rootAbs = resolve(extensionRoot);
  const entry = resolve(rootAbs, main);
  // Must stay within the extension root (guards `..` traversal and absolute-path `main`).
  if (entry !== rootAbs && !entry.startsWith(rootAbs + sep)) {
    throw new UnresolvableEntrypointError(extensionRoot, main);
  }
  if (
    !(await fileSystem.exists(entry).pipe(runFileSystem)) ||
    (await fileSystem.stat(entry).pipe(runFileSystem)).type !== 'File'
  ) {
    throw new UnresolvableEntrypointError(extensionRoot, main);
  }
  // Re-check containment on the REAL path: an in-root symlink pointing outside the extension would
  // pass the string check above but hash foreign bytes. realpath resolves the link, then we assert
  // the resolved target is still inside the (real) root.
  const realRoot = await fileSystem.realPath(rootAbs).pipe(runFileSystem);
  const realEntry = await fileSystem.realPath(entry).pipe(runFileSystem);
  if (realEntry !== realRoot && !realEntry.startsWith(realRoot + sep)) {
    throw new UnresolvableEntrypointError(extensionRoot, main);
  }
  return entry;
};

export const resolveEntrypoint = async (extensionRoot: string): Promise<string | null> => {
  const pkg = JSON.parse(await fileSystem.readFileString(join(extensionRoot, 'package.json')).pipe(runFileSystem)) as {
    main?: string;
  };
  return resolveEntrypointFromMain(extensionRoot, pkg.main);
};

/*
 * Compute the composite digest of an extracted extension. `dir` may be the extension root or a
 * parent that contains it (a raw .vsix unzip); resolveExtensionRoot handles both. Host-side:
 * the caller has already extracted (swap) or docker-cp'd (verify) the tree to the host.
 */
export const computeExtensionDigest = async (dir: string, rawPkgJson?: string): Promise<ExtensionDigest> => {
  const root = await resolveExtensionRoot(dir);
  // Read package.json ONCE and derive everything from it: the digest (canonical bytes) and the
  // entrypoint (`main`). Callers that already read it (swap, for name/version validation) pass it
  // in so the file isn't read a second/third time per extension.
  const raw = rawPkgJson ?? (await fileSystem.readFileString(join(root, 'package.json')).pipe(runFileSystem));
  const pkgJsonDigest = sha256(canonicalPackageJson(raw));
  const { main } = JSON.parse(raw) as { main?: string };
  const entry = await resolveEntrypointFromMain(root, main);
  const bundleDigest = isNull(entry) ? null : sha256(Buffer.from(await fileSystem.readFile(entry).pipe(runFileSystem)));
  return { pkgJsonDigest, bundleDigest };
};
