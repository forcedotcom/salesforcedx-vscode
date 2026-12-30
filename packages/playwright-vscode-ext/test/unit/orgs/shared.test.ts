/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as ChildProcess from 'node:child_process';
import { SfdxHome } from '@salesforce/sf-core';
import type * as SfCoreNode from '@salesforce/sf-core/node';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execAsync, getOrgAuthFields } from '../../../src/orgs/shared';
import type { OrgDisplayResult, SavedOrgMetadata } from '../../../src/orgs/types';

let authDirectory: string;

vi.mock('@salesforce/sf-core/node', async importOriginal => ({
  ...(await importOriginal<typeof SfCoreNode>()),
  SfdxHomeLayer: Layer.effect(
    SfdxHome,
    Effect.sync(() => authDirectory)
  )
}));

vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof ChildProcess>('node:child_process');
  return {
    ...actual,
    exec: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: vi.fn() })
  };
});

const display = { username: 'test@example.com', instanceUrl: 'https://example.my.salesforce.com' };
const user = { id: '005000000000001', orgId: '00D000000000001' };

const mockOrgCli = (
  orgDisplay: OrgDisplayResult['result'] = { ...display, apiVersion: '68.0' },
  tokenResult: { accessToken: string } | null = { accessToken: 'test-token' }
): void => {
  const results: Record<string, unknown> = {
    'sf org display -o testOrg --json': orgDisplay,
    'sf org auth show-access-token -o testOrg --json': tokenResult,
    'sf org display user -o testOrg --json': user
  };
  vi.mocked(execAsync).mockImplementation(command =>
    Promise.resolve({ stdout: JSON.stringify({ result: results[command] }), stderr: '' })
  );
};

const saveOrgMetadata = (metadata: typeof SavedOrgMetadata.Encoded & Record<string, unknown>) =>
  writeFile(join(authDirectory, `${display.username}.json`), JSON.stringify(metadata));

beforeEach(async () => {
  authDirectory = await mkdtemp(join(tmpdir(), 'playwright-org-auth-'));
  mockOrgCli();
});

afterEach(() => rm(authDirectory, { recursive: true, force: true }));

it.each([
  { namespacePrefix: null, expectedNamespacePrefix: '' },
  { namespacePrefix: undefined, expectedNamespacePrefix: undefined },
  { namespacePrefix: 'managed', expectedNamespacePrefix: 'managed' }
])(
  'preserves session metadata for namespace $namespacePrefix',
  async ({ namespacePrefix, expectedNamespacePrefix }) => {
    await saveOrgMetadata({
      username: display.username,
      orgId: '00D000000000002',
      userId: '005000000000002',
      instanceApiVersion: '67.0',
      instanceName: 'USA9S',
      orgEdition: 'Developer',
      namespacePrefix,
      isDevHub: false,
      isScratch: true,
      isSandbox: false,
      accessToken: 'must-not-leak',
      refreshToken: 'must-not-leak'
    });

    expect(await getOrgAuthFields('testOrg')).toStrictEqual({
      instanceUrl: display.instanceUrl,
      accessToken: 'test-token',
      instanceApiVersion: '68.0',
      sessionContext: {
        username: display.username,
        orgId: '00D000000000002',
        userId: user.id,
        instanceName: 'USA9S',
        orgEdition: 'Developer',
        namespacePrefix: expectedNamespacePrefix,
        isDevHub: false,
        isScratch: true,
        isSandbox: false
      }
    });
  }
);

it('reports a missing access token when the CLI returns a null result', async () => {
  mockOrgCli(display, null);

  await expect(getOrgAuthFields('testOrg')).rejects.toThrow(
    'Org testOrg did not return an instance URL and access token.'
  );
});

it.each([
  { instanceApiVersion: '67.0', expected: '67.0' },
  { instanceApiVersion: undefined, expected: '64.0' }
])('uses API version $expected when CLI display omits apiVersion', async ({ instanceApiVersion, expected }) => {
  mockOrgCli(display);
  await saveOrgMetadata({ username: display.username, instanceApiVersion });

  expect((await getOrgAuthFields('testOrg')).instanceApiVersion).toBe(expected);
});

it('uses the CLI user and org IDs when saved metadata omits the IDs', async () => {
  await saveOrgMetadata({ username: display.username });

  const result = await getOrgAuthFields('testOrg');

  expect(result.sessionContext.userId).toBe(user.id);
  expect(result.sessionContext.orgId).toBe(user.orgId);
});

it('rejects a deleted existing org before reading its access token', async () => {
  mockOrgCli({ ...display, status: 'Deleted' });

  await expect(getOrgAuthFields('testOrg')).rejects.toThrow('Org testOrg is deleted.');
  expect(execAsync).toHaveBeenCalledOnce();
});
