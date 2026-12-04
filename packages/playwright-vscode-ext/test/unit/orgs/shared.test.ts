/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AuthInfo } from '@salesforce/core';
import type * as SalesforceCore from '@salesforce/core';
import { ExitCode } from 'effect/process/ChildProcessSpawner';
import * as Effect from 'effect/Effect';
import { getOrgAuthFields } from '../../../src/orgs/shared';
import { executeCommand } from '../../../src/utils/platform';
import type * as Platform from '../../../src/utils/platform';

vi.mock('@salesforce/core', async () => ({
  ...(await vi.importActual<typeof SalesforceCore>('@salesforce/core')),
  AuthInfo: { create: vi.fn() }
}));

vi.mock('../../../src/utils/platform', async importOriginal => ({
  ...(await importOriginal<typeof Platform>()),
  executeCommand: vi.fn()
}));

beforeEach(() => {
  vi.mocked(executeCommand).mockImplementation(command =>
    Effect.succeed({
      status: ExitCode(0),
      stdout: JSON.stringify(
        command._tag === 'StandardCommand' && command.command.includes('show-access-token')
          ? { result: { accessToken: 'test-token' } }
          : command._tag === 'StandardCommand' && command.command.includes('display user')
            ? { result: { id: '005000000000001', orgId: '00D000000000001' } }
            : {
                result: {
                  username: 'test@example.com',
                  instanceUrl: 'https://example.my.salesforce.com',
                  apiVersion: '68.0'
                }
              }
      ),
      stderr: ''
    })
  );
});

it.each([
  { namespacePrefix: null, expectedNamespacePrefix: '' },
  { namespacePrefix: undefined, expectedNamespacePrefix: undefined },
  { namespacePrefix: 'managed', expectedNamespacePrefix: 'managed' }
])(
  'preserves session metadata for namespace $namespacePrefix',
  async ({ namespacePrefix, expectedNamespacePrefix }) => {
    const authInfoCreate = vi.mocked(AuthInfo.create);
    authInfoCreate.mockResolvedValue({
      getFields: () => ({
        username: 'test@example.com',
        orgId: '00D000000000001',
        userId: '005000000000001',
        instanceName: 'USA9S',
        orgEdition: 'Developer',
        namespacePrefix,
        isDevHub: false,
        isScratch: true,
        isSandbox: false,
        accessToken: 'must-not-leak',
        refreshToken: 'must-not-leak'
      })
    } as Awaited<ReturnType<typeof AuthInfo.create>>);

    const result = await getOrgAuthFields('testOrg');

    expect(result.sessionContext.namespacePrefix).toBe(expectedNamespacePrefix);
    expect(result.sessionContext).toMatchObject({
      username: 'test@example.com',
      orgId: '00D000000000001',
      isScratch: true
    });
    expect(JSON.stringify(result.sessionContext)).not.toContain('must-not-leak');
    expect(result.accessToken).toBe('test-token');
  }
);

it('reports a missing access token when the CLI returns a null result', async () => {
  vi.mocked(executeCommand).mockImplementation(command =>
    Effect.succeed({
      status: ExitCode(0),
      stdout: JSON.stringify(
        command._tag === 'StandardCommand' && command.command.includes('show-access-token')
          ? { result: null }
          : command._tag === 'StandardCommand' && command.command.includes('display user')
            ? { result: { id: '005000000000001', orgId: '00D000000000001' } }
            : {
                result: {
                  username: 'test@example.com',
                  instanceUrl: 'https://example.my.salesforce.com',
                  apiVersion: '68.0'
                }
              }
      ),
      stderr: ''
    })
  );

  await expect(getOrgAuthFields('testOrg')).rejects.toThrow(
    'Org testOrg did not return an instance URL, API version, and access token.'
  );
});

it('reports the CLI user id in session context when AuthInfo has no user id', async () => {
  vi.mocked(AuthInfo.create).mockResolvedValue({
    getFields: () => ({ username: 'test@example.com', orgId: '00D000000000001', userId: undefined })
  } as Awaited<ReturnType<typeof AuthInfo.create>>);

  const result = await getOrgAuthFields('testOrg');

  expect(result.sessionContext.userId).toBe('005000000000001');
  expect(result.sessionContext.orgId).toBe('00D000000000001');
});

it('rejects a deleted existing org before reading its access token', async () => {
  vi.mocked(executeCommand).mockReturnValue(
    Effect.succeed({
      status: ExitCode(0),
      stdout: JSON.stringify({
        result: {
          username: 'test@example.com',
          instanceUrl: 'https://example.my.salesforce.com',
          apiVersion: '68.0',
          status: 'Deleted'
        }
      }),
      stderr: ''
    })
  );

  await expect(getOrgAuthFields('testOrg')).rejects.toThrow('Org testOrg is deleted.');
  expect(executeCommand).toHaveBeenCalledOnce();
});
