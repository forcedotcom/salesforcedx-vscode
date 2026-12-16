/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import assert from 'node:assert/strict';
import { open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type * as Os from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// Vitest mocks ESM node:os; legacy core's ConfigFile and AliasAccessor use the native CJS lookup.
const os: typeof Os = createRequire(import.meta.url)('node:os');
export const nativeHomedir = () => os.homedir();

const readIfPresent = async (file: string) => {
  const handle = await open(file, 'r').catch((error: NodeJS.ErrnoException) =>
    error.code === 'ENOENT' ? undefined : Promise.reject(error)
  );
  if (!handle) return undefined;
  return handle
    .readFile()
    .then(async bytes => ({ bytes, mtimeNs: (await handle.stat({ bigint: true })).mtimeNs }))
    .finally(() => handle.close());
};

/** Detect possible leaks without rolling back writes from another CLI process. */
export const snapshotSfHome = async (home: string, fixtureUsernames: readonly string[]) => {
  const stateFiles = ['config.json', 'alias.json', 'key.json', ...fixtureUsernames.map(username => `${username}.json`)];
  const snapshots = await Promise.all(
    ['.sfdx', '.sf']
      .flatMap(folder => stateFiles.map(name => join(folder, name)))
      .map(async name => {
        const file = join(home, name);
        return { file, original: await readIfPresent(file) };
      })
  );
  return async () => {
    const changed = (
      await Promise.all(
        snapshots.map(async ({ file, original }) =>
          isDeepStrictEqual(await readIfPresent(file), original) ? [] : [file]
        )
      )
    ).flat();
    assert.equal(
      changed.length,
      0,
      `Salesforce CLI state changed outside the fixture home; left untouched:\n${changed.join('\n')}`
    );
  };
};
