/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { nls } from '../../../../src/messages/nls';
import type { ProcessorInputOutput } from '../../../../src/oas/documentProcessorPipeline/processorStep';

describe('methodValidationStep', () => {
  it('preserves source order for multiple method mismatches', async () => {
    vi.mocked(vscode.languages.createDiagnosticCollection).mockReturnValue({
      clear: vi.fn()
    } as unknown as vscode.DiagnosticCollection);
    const { methodValidationStep } =
      await import('../../../../src/oas/documentProcessorPipeline/methodValidationStep.js');
    const methodNames = ['firstMethod', 'secondMethod'];
    const input: ProcessorInputOutput = {
      errors: [],
      eligibleMethodNames: [...methodNames, 'firstMethod', 'eligibleOperation'],
      openAPIDoc: {
        openapi: '3.0.0',
        info: { title: 'Test API', version: '1.0.0' },
        paths: {
          '/operations': {
            post: {
              operationId: 'firstOperation',
              responses: { 200: { description: 'OK', links: { next: { operationId: 'linkedOperation' } } } }
            },
            get: { operationId: 'secondOperation', responses: {} }
          },
          '/other': {
            get: { operationId: 'firstOperation', responses: {} },
            post: { operationId: 'eligibleOperation', responses: {} }
          }
        }
      }
    };
    const localize = vi.spyOn(nls, 'localize');

    await Effect.runPromise(methodValidationStep(input));

    expect(localize.mock.calls).toEqual([
      ...methodNames.map(methodName => ['eligible_method_not_in_doc', methodName]),
      ['ineligible_method_in_doc', 'firstOperation'],
      ['ineligible_method_in_doc', 'linkedOperation'],
      ['ineligible_method_in_doc', 'secondOperation']
    ]);
  });
});
