/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import type { AsyncTestOptions } from 'salesforcedx-vscode-services';
import { ApexTestService } from 'salesforcedx-vscode-services/src/core/apexTestService';
import { FailedToCreateConnectionError } from 'salesforcedx-vscode-services/src/core/connectionService';
import type * as vscode from 'vscode';
import { nls } from '../../../src/messages';
import { buildTestPayload as buildTestPayloadEffect } from '../../../src/utils/payloadBuilder';

const buildAsyncPayload = vi.fn<ApexTestService['buildAsyncPayload']>();
const mockPayload: AsyncTestOptions = { testLevel: 'RunSpecifiedTests' };
const createMockTestItem = (id: string): vscode.TestItem => ({ id, label: `Label for ${id}` }) as vscode.TestItem;

const buildTestPayload = (testsToRun: vscode.TestItem[], codeCoverage = false) =>
  buildTestPayloadEffect(testsToRun, codeCoverage).pipe(
    Effect.provideService(ExtensionProviderService, {
      getServicesApi: Effect.succeed({ services: { ApexTestService } })
    } as unknown as ExtensionProviderService),
    Effect.provideService(ApexTestService, { buildAsyncPayload } as unknown as ApexTestService)
  );

describe('payloadBuilder', () => {
  beforeEach(() => {
    buildAsyncPayload.mockReset().mockReturnValue(Effect.succeed(mockPayload));
  });

  it.each([
    {
      name: 'suite',
      ids: ['suite:MyTestSuite'],
      options: { suiteNames: 'MyTestSuite' },
      hasSuite: true,
      hasClass: false
    },
    {
      name: 'multiple suites',
      ids: ['suite:MySuite1', 'suite:MySuite2'],
      options: { suiteNames: 'MySuite1,MySuite2' },
      hasSuite: true,
      hasClass: false
    },
    {
      name: 'single class',
      ids: ['class:MyTestClass'],
      options: { classNames: 'MyTestClass' },
      hasSuite: false,
      hasClass: true
    },
    {
      name: 'multiple classes',
      ids: ['class:Class1', 'class:Class2'],
      options: { classNames: 'Class1,Class2' },
      hasSuite: false,
      hasClass: false
    },
    {
      name: 'methods from the same class',
      ids: ['method:MyClass.testMethod1', 'method:MyClass.testMethod2'],
      options: { tests: 'MyClass.testMethod1,MyClass.testMethod2' },
      hasSuite: false,
      hasClass: false
    },
    {
      name: 'methods from different classes',
      ids: ['method:Class1.testMethod1', 'method:Class2.testMethod2'],
      options: { tests: 'Class1.testMethod1,Class2.testMethod2' },
      hasSuite: false,
      hasClass: false
    },
    {
      name: 'namespaced methods',
      ids: ['method:CodeBuilder.ApplicationTest.testMethod1', 'method:CodeBuilder.ApplicationTest.testMethod2'],
      options: { tests: 'CodeBuilder.ApplicationTest.testMethod1,CodeBuilder.ApplicationTest.testMethod2' },
      hasSuite: false,
      hasClass: false
    },
    {
      name: 'namespaced and non-namespaced methods',
      ids: ['method:FooTest.testFoo', 'method:CodeBuilder.ApplicationTest.testApp'],
      options: { tests: 'FooTest.testFoo,CodeBuilder.ApplicationTest.testApp' },
      hasSuite: false,
      hasClass: false
    },
    {
      name: 'methods in preference to classes',
      ids: ['class:MyClass', 'method:OtherClass.testMethod'],
      options: { tests: 'OtherClass.testMethod' },
      hasSuite: false,
      hasClass: false
    },
    {
      // Explicit mixed selections are rejected by ApexTestExecutionService.runTests, not this helper.
      name: 'classes when the selection also contains a suite',
      ids: ['suite:MySuite', 'class:MyClass'],
      options: { classNames: 'MyClass' },
      hasSuite: false,
      hasClass: true
    }
  ])('builds a payload for $name', async ({ ids, options, hasSuite, hasClass }) => {
    const result = await Effect.runPromise(buildTestPayload(ids.map(createMockTestItem)));

    expect(result).toEqual({ payload: mockPayload, hasSuite, hasClass });
    expect(buildAsyncPayload).toHaveBeenCalledExactlyOnceWith({
      testLevel: 'RunSpecifiedTests',
      tests: undefined,
      classNames: undefined,
      suiteNames: undefined,
      skipCodeCoverage: true,
      ...options
    });
  });

  it('requests code coverage when enabled', async () => {
    await Effect.runPromise(buildTestPayload([createMockTestItem('class:MyTestClass')], true));

    expect(buildAsyncPayload).toHaveBeenCalledExactlyOnceWith({
      testLevel: 'RunSpecifiedTests',
      tests: undefined,
      classNames: 'MyTestClass',
      suiteNames: undefined,
      skipCodeCoverage: false
    });
  });

  it('reports an unresolved suite name without calling the payload service', async () => {
    const error = await Effect.runPromise(buildTestPayload([createMockTestItem('suite:')]).pipe(Effect.flip));

    expect(error).toMatchObject({
      _tag: 'SuiteNameUnresolvedError',
      message: nls.localize('apex_test_suite_name_not_determined_message')
    });
    expect(buildAsyncPayload).not.toHaveBeenCalled();
  });

  it('maps a payload service failure to the localized PayloadBuildError', async () => {
    buildAsyncPayload.mockReturnValue(Effect.fail(new FailedToCreateConnectionError({ message: 'Connection failed' })));

    const error = await Effect.runPromise(
      buildTestPayload([createMockTestItem('class:MyTestClass')]).pipe(Effect.flip)
    );

    expect(error).toMatchObject({
      _tag: 'PayloadBuildError',
      message: nls.localize('apex_test_payload_build_failed_message')
    });
    expect(buildAsyncPayload).toHaveBeenCalledExactlyOnceWith({
      testLevel: 'RunSpecifiedTests',
      tests: undefined,
      classNames: 'MyTestClass',
      suiteNames: undefined,
      skipCodeCoverage: true
    });
  });

  it('rejects an empty selection without calling the payload service', async () => {
    const error = await Effect.runPromise(buildTestPayload([]).pipe(Effect.flip));

    expect(error).toMatchObject({
      _tag: 'PayloadBuildError',
      message: nls.localize('apex_test_payload_build_failed_message')
    });
    expect(buildAsyncPayload).not.toHaveBeenCalled();
  });
});
