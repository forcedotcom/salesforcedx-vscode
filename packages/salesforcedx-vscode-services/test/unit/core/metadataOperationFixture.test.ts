/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { AuthInfo, StateAggregator } from '@salesforce/core';
import { AliasService } from '@salesforce/vscode-services/v2';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import type * as Os from 'node:os';
import { join } from 'node:path';
import { nativeHomedir, snapshotSfHome } from '../support/fixtureHome.mjs';
import { assertSdkHome } from '../support/isolateSdkHome.js';
import { createMetadataOperationTest } from '../support/metadataOperation.js';

it('reloads persisted credentials and updates aliases only under the fixture home', async () => {
  const checkOriginalHome = await snapshotSfHome(nativeHomedir(), ['operation@example.com']);
  const fixture = await createMetadataOperationTest();
  try {
    const home = join(fixture.root.fsPath, 'home');
    assertSdkHome(home);
    await StateAggregator.clearInstanceAsync();
    const username = fixture.connection.getUsername();
    assert.ok(username);
    await expect(stat(join(home, '.sfdx', `${username}.json`))).resolves.toBeDefined();
    assertSdkHome(home);
    const fresh = await AuthInfo.create({ username });
    expect(fresh.getFields(true)).toMatchObject({
      accessToken: 'fixture-secret',
      refreshToken: 'fixture-refresh-secret'
    });
    const aliasFile = join(home, '.sfdx', 'alias.json');
    const { aliases } = await StateAggregator.getInstance();
    assertSdkHome(home);
    await aliases.setAndSave('operation', username);
    expect(JSON.parse(await readFile(aliasFile, 'utf8'))).toMatchObject({ orgs: { operation: username } });
    await fixture.runtime.runPromise(AliasService.use(service => service.unsetAliases(['operation'])));
    expect(JSON.parse(await readFile(aliasFile, 'utf8')).orgs).toEqual({});
    await checkOriginalHome();
  } finally {
    await fixture.dispose();
  }
});

it('refuses to set up SDK state when the native home still points at the original CLI home', async () => {
  const home = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'v4-misdirected-home-'));
  try {
    const alias = join(home, '.sfdx', 'alias.json');
    await mkdir(join(home, '.sfdx'));
    await writeFile(alias, '{"orgs":{"sentinel":"developer@example.com"}}');
    const check = await snapshotSfHome(home, ['operation@example.com']);
    const os: typeof Os = createRequire(import.meta.url)('node:os');
    const homedir = vi.spyOn(os, 'homedir').mockReturnValue(home);
    try {
      await expect(createMetadataOperationTest().then(async fixture => fixture.dispose())).rejects.toThrow(
        'Core must see the fixture home'
      );
      await check();
    } finally {
      homedir.mockRestore();
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('reports unexpected CLI changes without reverting an independent alias or config edit', async () => {
  const home = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'v4-snapshot-home-'));
  try {
    const sf = join(home, '.sf');
    const sfdx = join(home, '.sfdx');
    await Promise.all([mkdir(sf), mkdir(sfdx)]);
    const sfdxConfig = join(sfdx, 'config.json');
    const sfConfig = join(sf, 'config.json');
    const alias = join(sfdx, 'alias.json');
    const original = '{ "target-org": "developer" }\n';
    await Promise.all([writeFile(sfConfig, original), writeFile(alias, '{"orgs":{}}')]);
    const mtime = (await stat(sfConfig)).mtimeMs;
    const check = await snapshotSfHome(home, ['operation@example.com']);
    const aliases = '{"orgs":{"new":"developer@example.com"}}';
    await Promise.all([writeFile(sfdxConfig, original), writeFile(alias, aliases)]);
    const aliasMtime = (await stat(alias)).mtimeMs;
    const [result] = await Promise.allSettled([check()]);
    await expect(readFile(alias, 'utf8')).resolves.toBe(aliases);
    await expect(stat(alias)).resolves.toHaveProperty('mtimeMs', aliasMtime);
    await expect(stat(sfConfig)).resolves.toHaveProperty('mtimeMs', mtime);
    await expect(readFile(sfdxConfig, 'utf8')).resolves.toBe(original);
    expect(result).toMatchObject({
      status: 'rejected',
      reason: expect.objectContaining({ message: expect.stringContaining('alias.json') })
    });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
