/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { GitHub, type Release } from '@salesforce/octokit-effect';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import { expect, it } from 'vitest';
import { pendingReleaseReferences } from './pendingReleaseReferences.mts';

const stable = { tag_name: 'v68.4.1', draft: false, prerelease: false };
const run = (releases: readonly Release[], changelog: string) =>
  pendingReleaseReferences('owner', 'repo').pipe(
    Effect.provide([
      Layer.mock(GitHub, { listReleases: () => Effect.succeed(releases) }),
      FileSystem.layerNoop({ readFileString: () => Effect.succeed(changelog) })
    ]),
    Effect.runPromise
  );

it('skips drafts and prereleases and deduplicates references in the exact stable section', async () => {
  await expect(
    run(
      [{ ...stable, draft: true, tag_name: 'v68.5.0' }, { ...stable, prerelease: true, tag_name: 'v68.4.2' }, stable],
      '# 68.4.10\r\nissues/99\r\n# 68.4.1 - Notes\r\n## Fixes\r\nissues/7 issues/7 discussions/8\r\n# 68.4.0\r\ndiscussions/99'
    )
  ).resolves.toEqual({ version: '68.4.1', issues: ['7'], discussions: ['8'] });
});

it('returns no references if the release section is missing', async () => {
  await expect(run([stable], '# 68.4.10\nissues/99')).resolves.toEqual({
    version: '68.4.1',
    issues: [],
    discussions: []
  });
});

it('fails if there is no stable release', async () => {
  await expect(run([{ ...stable, draft: true }], '')).rejects.toThrow('No stable GitHub release found');
});

it('rejects a malformed stable tag', async () => {
  await expect(run([{ ...stable, tag_name: 'v68.4.1-invalid' }], '')).rejects.toThrow('Invalid stable release tag');
});
