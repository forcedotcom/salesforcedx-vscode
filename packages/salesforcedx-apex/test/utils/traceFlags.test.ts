/*
 * Copyright (c) 2021, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { SinonStub } from 'sinon';
import { AuthInfo, ConfigAggregator, Connection } from '@salesforce/core';
import { MockTestOrgData, TestContext } from '@salesforce/core/testSetup';
import { fail } from 'node:assert';
import { ensureTraceFlags } from '../../src/utils/traceFlags';
import { nls } from '../../src/i18n';

describe('Trace Flags', () => {
  const $$ = new TestContext();
  const testData = new MockTestOrgData();
  const USER_ID = '005000000000001';
  let mockConnection: Connection;
  let queryStub: SinonStub;
  let toolingCreateStub: SinonStub;
  let toolingQueryStub: SinonStub;
  let toolingUpdateStub: SinonStub;

  beforeEach(async () => {
    await $$.stubAuths(testData);
    mockConnection = await Connection.create({
      authInfo: await AuthInfo.create({
        username: testData.username
      })
    });
    $$.SANDBOX.stub(ConfigAggregator.prototype, 'getPropertyValue')
      .withArgs('defaultusername')
      .returns(testData.username);
  });

  it('should validate an existing trace flag', async () => {
    const currDate = Date.now();
    queryStub = $$.SANDBOX.stub($$, 'fakeConnectionRequest');
    toolingCreateStub = $$.SANDBOX.stub(mockConnection.tooling, 'create');
    toolingQueryStub = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    toolingUpdateStub = $$.SANDBOX.stub(mockConnection.tooling, 'update');

    queryStub.onFirstCall().resolves({ done: true, totalSize: 1, records: [{ Id: USER_ID }] });
    toolingQueryStub.onFirstCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '7tf000000000001',
          DebugLevelId: '7dl000000000001',
          LogType: 'developer_log',
          StartDate: null,
          ExpirationDate: null,
          DebugLevel: { ApexCode: '', VisualForce: '' }
        }
      ]
    });
    toolingUpdateStub
      .onFirstCall()
      .resolves({ success: true, id: '7dl000000000001', errors: [] })
      .onSecondCall()
      .resolves({ success: true, id: '7tf000000000001', errors: [] });

    const ensure = await ensureTraceFlags(mockConnection);

    expect(ensure).toBe(true);
    expect(queryStub.callCount).toBe(1);
    expect(toolingQueryStub.callCount).toBe(1);
    const queryArgs = toolingQueryStub.getCall(0).args;
    expect(queryArgs[0]).toContain(`TracedEntityId='${USER_ID}'`);

    expect(toolingUpdateStub.callCount).toBe(2);

    let updateArgs = toolingUpdateStub.getCall(0).args;
    expect(updateArgs[0]).toBe('DebugLevel');
    expect(updateArgs[1].Id).toBe('7dl000000000001');
    expect(updateArgs[1].ApexCode).toBe('FINEST');
    expect(updateArgs[1].Visualforce).toBe('FINER');

    updateArgs = toolingUpdateStub.getCall(1).args;
    expect(updateArgs[0]).toBe('TraceFlag');
    expect(updateArgs[1].Id).toBe('7tf000000000001');
    expect(updateArgs[1].StartDate).not.toBe('');
    const expDate = new Date(updateArgs[1].ExpirationDate);
    expect(expDate.getTime() - currDate).toBeGreaterThan(60_000 * 29);

    expect(toolingCreateStub.called).toBe(false);
  });

  it('should return false if updating the debug level fails', async () => {
    queryStub = $$.SANDBOX.stub($$, 'fakeConnectionRequest');
    toolingQueryStub = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    toolingUpdateStub = $$.SANDBOX.stub(mockConnection.tooling, 'update');

    queryStub.onFirstCall().resolves({ done: true, totalSize: 1, records: [{ Id: USER_ID }] });
    toolingQueryStub.onFirstCall().resolves({
      done: true,
      totalSize: 1,
      records: [
        {
          Id: '7tf000000000001',
          DebugLevelId: '7dl000000000001',
          LogType: 'developer_log',
          StartDate: null,
          ExpirationDate: null,
          DebugLevel: { ApexCode: '', VisualForce: '' }
        }
      ]
    });
    toolingUpdateStub.onFirstCall().resolves({ success: false, errors: [{ message: 'update failed' }] });

    const ensure = await ensureTraceFlags(mockConnection);

    expect(ensure).toBe(false);
  });

  it('should create a new trace flag', async () => {
    const currDate = Date.now();
    queryStub = $$.SANDBOX.stub($$, 'fakeConnectionRequest');
    toolingCreateStub = $$.SANDBOX.stub(mockConnection.tooling, 'create');
    toolingQueryStub = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    toolingUpdateStub = $$.SANDBOX.stub(mockConnection.tooling, 'update');

    queryStub.onFirstCall().resolves({ done: true, totalSize: 1, records: [{ Id: USER_ID }] });
    toolingQueryStub.onFirstCall().resolves({
      done: true,
      totalSize: 0,
      records: []
    });

    toolingCreateStub
      .onFirstCall()
      .resolves({ success: true, id: '7dl000000000002', errors: [] })
      .onSecondCall()
      .resolves({ success: true, id: '7tf000000000002', errors: [] });

    const ensure = await ensureTraceFlags(mockConnection);

    expect(ensure).toBe(true);
    expect(queryStub.callCount).toBe(1);
    expect(toolingQueryStub.callCount).toBe(1);

    let createArgs = toolingCreateStub.getCall(0).args;
    expect(createArgs[0]).toBe('DebugLevel');
    expect(createArgs[1].DeveloperName).toContain('SFDC_DevConsole');
    expect(createArgs[1].MasterLabel).toContain('SFDC_DevConsole');
    expect(createArgs[1].ApexCode).toBe('FINEST');
    expect(createArgs[1].Visualforce).toBe('FINER');

    createArgs = toolingCreateStub.getCall(1).args;
    expect(createArgs[0]).toBe('TraceFlag');
    expect(createArgs[1].TracedEntityId).toBe(USER_ID);
    expect(createArgs[1].LogType).toBe('DEVELOPER_LOG');
    expect(createArgs[1].DebugLevelId).toBe('7dl000000000002');
    expect(createArgs[1].StartDate).not.toBe('');
    const expDate = new Date(createArgs[1].ExpirationDate);
    expect(expDate.getTime() - currDate).toBeGreaterThan(60_000 * 29);
  });

  it('should return false if creating trace flag fails', async () => {
    queryStub = $$.SANDBOX.stub($$, 'fakeConnectionRequest');
    toolingCreateStub = $$.SANDBOX.stub(mockConnection.tooling, 'create');
    toolingQueryStub = $$.SANDBOX.stub(mockConnection.tooling, 'query');

    queryStub.onFirstCall().resolves({ done: true, totalSize: 1, records: [{ Id: USER_ID }] });
    toolingQueryStub.onFirstCall().resolves({
      done: true,
      totalSize: 0,
      records: []
    });

    toolingCreateStub
      .onFirstCall()
      .resolves({ success: true, id: '7dl000000000003', errors: [] })
      .onSecondCall()
      .resolves({ success: false, errors: [{ message: 'create failed' }] });

    const ensure = await ensureTraceFlags(mockConnection);

    expect(ensure).toBe(false);
  });

  it('should raise error for missing username', async () => {
    $$.SANDBOX.stub(mockConnection, 'getUsername').returns(undefined);

    try {
      await ensureTraceFlags(mockConnection);
      fail('Expected an error');
    } catch (err) {
      expect(err.message).toBe(nls.localize('error_no_default_username'));
    }
  });

  it('should raise error for unknown user', async () => {
    $$.SANDBOX.stub($$, 'fakeConnectionRequest').onFirstCall().resolves({ totalSize: 0, done: true, records: [] });

    try {
      await ensureTraceFlags(mockConnection);
      fail('Expected an error');
    } catch (err) {
      expect(err.message).toBe(nls.localize('trace_flags_unknown_user'));
    }
  });

  it('should raise error on failure to create debug level', async () => {
    queryStub = $$.SANDBOX.stub($$, 'fakeConnectionRequest');
    toolingCreateStub = $$.SANDBOX.stub(mockConnection.tooling, 'create');
    toolingQueryStub = $$.SANDBOX.stub(mockConnection.tooling, 'query');

    queryStub.onFirstCall().resolves({ done: true, totalSize: 1, records: [{ Id: USER_ID }] });
    toolingQueryStub.onFirstCall().resolves({
      done: true,
      totalSize: 0,
      records: []
    });
    toolingCreateStub.onFirstCall().resolves({ success: false, errors: [{ message: 'create failed' }] });

    try {
      await ensureTraceFlags(mockConnection);
      fail('Expected to raise an error');
    } catch (err) {
      expect(err.message).toBe(nls.localize('trace_flags_failed_to_create_debug_level'));
    }
  });

  it('should raise error on failure to find debug level', async () => {
    queryStub = $$.SANDBOX.stub($$, 'fakeConnectionRequest');
    toolingQueryStub = $$.SANDBOX.stub(mockConnection.tooling, 'query');
    const debugLevelName = "'" + 'SFDC_Test';

    queryStub.onFirstCall().resolves({ done: true, totalSize: 1, records: [{ Id: USER_ID }] });
    toolingQueryStub
      .onFirstCall()
      .resolves({ done: true, totalSize: 0, records: [] })
      .onSecondCall()
      .resolves({ done: true, totalSize: 0, records: [] });

    try {
      await ensureTraceFlags(mockConnection, debugLevelName);
      fail('Expected to raise an error');
    } catch (err) {
      expect(err.message).toBe(nls.localize('trace_flags_failed_to_find_debug_level', debugLevelName));
    }
  });

  it.each(['missing', 'expired', 'later'] as const)(
    'renews the newest existing flag in place with %s expiry, retaining its debug level',
    async expiration => {
      const now = Date.now();
      const expirationDate =
        expiration === 'missing' ? undefined : new Date(now + (expiration === 'later' ? 3_600_000 : -1)).toISOString();
      $$.SANDBOX.stub($$, 'fakeConnectionRequest').resolves({
        done: true,
        totalSize: 1,
        records: [{ Id: USER_ID }]
      });
      const query = $$.SANDBOX.stub(mockConnection.tooling, 'query').resolves({
        done: true,
        totalSize: 1,
        records: [{ Id: '7tf000000000001', DebugLevelId: '7dl000000000001', ExpirationDate: expirationDate }]
      });
      const update: SinonStub = $$.SANDBOX.stub(mockConnection.tooling, 'update')
        .onFirstCall()
        .resolves({ success: true, id: '7dl000000000001', errors: [] })
        .onSecondCall()
        .resolves({ success: true, id: '7tf000000000001', errors: [] });
      const create = $$.SANDBOX.stub(mockConnection.tooling, 'create');
      const remove = $$.SANDBOX.stub(mockConnection.tooling, 'delete');

      expect(await ensureTraceFlags(mockConnection, 'IgnoredForExistingFlag')).toBe(true);
      expect(query.firstCall.args[0]).toContain('ORDER BY CreatedDate DESC LIMIT 1');
      expect(update.firstCall.args).toEqual([
        'DebugLevel',
        {
          Id: '7dl000000000001',
          ApexCode: 'FINEST',
          Visualforce: 'FINER'
        }
      ]);
      const writtenExpiration = update.secondCall.args[1].ExpirationDate;
      if (expiration === 'later') expect(writtenExpiration).toBe(expirationDate);
      else expect(Date.parse(writtenExpiration) - now).toBeGreaterThanOrEqual(1_800_000);
      expect(create.called).toBe(false);
      expect(remove.called).toBe(false);
    }
  );

  it('uses an explicitly named debug level for a new flag without changing its categories', async () => {
    $$.SANDBOX.stub($$, 'fakeConnectionRequest').resolves({ done: true, totalSize: 1, records: [{ Id: USER_ID }] });
    const query = $$.SANDBOX.stub(mockConnection.tooling, 'query')
      .onFirstCall()
      .resolves({ done: true, totalSize: 0, records: [] })
      .onSecondCall()
      .resolves({ done: true, totalSize: 1, records: [{ Id: '7dl000000000001' }] });
    const create = $$.SANDBOX.stub(mockConnection.tooling, 'create').resolves({
      success: true,
      id: '7tf000000000001',
      errors: []
    });
    const update = $$.SANDBOX.stub(mockConnection.tooling, 'update');

    expect(await ensureTraceFlags(mockConnection, "Custom'Level")).toBe(true);
    expect(query.secondCall.args[0]).toContain("DeveloperName = 'Custom\\'Level'");
    expect(create.firstCall.args).toEqual(['TraceFlag', expect.objectContaining({ DebugLevelId: '7dl000000000001' })]);
    expect(create.callCount).toBe(1);
    expect(update.called).toBe(false);
  });

  it('rejects query errors as normal Promise errors, without FiberFailure prefixes', async () => {
    $$.SANDBOX.stub($$, 'fakeConnectionRequest').rejects(new Error('query unavailable'));
    await expect(ensureTraceFlags(mockConnection)).rejects.toEqual(new Error('query unavailable'));
  });
});
