/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import type { OpenAPIV3 } from 'openapi-types';
import { reconcileDuplicateSemanticPathsStep } from '../../../../src/oas/documentProcessorPipeline/reconcileDuplicateSemanticPathsStep';

describe('reconcileDuplicateSemanticPathsStep', () => {
  it('merges templated paths into the first one and renames path parameters at each level', async () => {
    const openAPIDoc: OpenAPIV3.Document = {
      openapi: '3.0.0',
      info: { title: 'Test API', version: '1.0.0' },
      paths: {
        '/pets': { get: { responses: {} } },
        '/pets/{petId}': {
          description: 'Find a pet',
          get: { responses: {}, parameters: [{ name: 'petId', in: 'path' }] }
        },
        '/pets/{id}': {
          parameters: [{ name: 'id', in: 'path' }],
          delete: {
            responses: {},
            parameters: [
              { name: 'id', in: 'path' },
              { name: 'id', in: 'query' },
              { $ref: '#/components/parameters/A' }
            ],
            callbacks: {
              deleted: {
                '{$request.body#/callbackUrl}': { post: { responses: {}, parameters: [{ name: 'id', in: 'path' }] } }
              }
            }
          }
        }
      }
    };

    const result = await reconcileDuplicateSemanticPathsStep({ openAPIDoc, errors: [] }).pipe(Effect.runPromise);

    expect(result.openAPIDoc.paths).toEqual({
      '/pets': { get: { responses: {} } },
      '/pets/{petId}': {
        description: 'Find a pet',
        get: { responses: {}, parameters: [{ name: 'petId', in: 'path' }] },
        parameters: [{ name: 'petId', in: 'path' }],
        delete: {
          responses: {},
          parameters: [
            { name: 'petId', in: 'path' },
            { name: 'id', in: 'query' },
            { $ref: '#/components/parameters/A' }
          ],
          callbacks: {
            deleted: {
              '{$request.body#/callbackUrl}': { post: { responses: {}, parameters: [{ name: 'petId', in: 'path' }] } }
            }
          }
        }
      }
    });
  });
});
