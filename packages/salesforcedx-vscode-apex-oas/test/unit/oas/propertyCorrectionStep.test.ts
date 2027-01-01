/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import { type OpenAPIV3 } from 'openapi-types';
import { propertyCorrectionStep } from '../../../src/oas/documentProcessorPipeline/propertyCorrectionStep';
import { type ProcessorInputOutput } from '../../../src/oas/documentProcessorPipeline/processorStep';

describe('propertyCorrectionStep', () => {
  let openAPIDoc: OpenAPIV3.Document;

  beforeEach(() => {
    openAPIDoc = {
      openapi: '3.0.0',
      info: {
        title: 'Test API',
        version: ''
      },
      security: [
        {
          apiKeyAuth: []
        }
      ],
      paths: {
        '/test': {
          description: '',
          get: {
            responses: {
              200: {
                description: 'this one is ok'
              },
              204: { description: '', content: {} },
              400: { $ref: '#/components/responses/BadRequest' }
            },
            parameters: [
              {
                name: 'testParam',
                in: 'query',
                description: ''
              }
            ],
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object'
                  }
                }
              }
            },
            security: [
              {
                apiKeyAuth: []
              }
            ]
          }
        }
      }
    };
  });

  const run = async (doc: OpenAPIV3.Document): Promise<OpenAPIV3.Document> => {
    const input: ProcessorInputOutput = {
      errors: [],
      openAPIDoc: doc
    };
    const output = await Effect.runPromise(propertyCorrectionStep(input));
    return output.openAPIDoc;
  };

  it('ensures info version is present', async () => {
    const result = await run(openAPIDoc);
    expect(result.info.version).toBe('1.0.0');
  });

  it('preserves the Aura server response', async () => {
    const result = await run(openAPIDoc);
    expect(result.servers).toBeUndefined();
  });

  it('fills descriptions and response content while preserving existing values', async () => {
    const result = await run(openAPIDoc);
    const defaultContent = { 'application/json': { schema: { type: 'object' } } };
    expect(result.paths['/test']).toMatchObject({
      description: 'Default description for the path.',
      get: {
        description: 'Default description for the operation.',
        responses: {
          200: { description: 'this one is ok', content: defaultContent },
          204: { description: 'Default description for the response.', content: {} },
          400: {
            $ref: '#/components/responses/BadRequest',
            description: 'Default description for the response.',
            content: defaultContent
          }
        },
        parameters: [{ name: 'testParam', in: 'query', description: 'Default description for the parameter.' }],
        requestBody: { description: 'Default description for the requestBody.' }
      }
    });
    expect(result.paths['/test']?.get?.responses[204]).toEqual({
      description: 'Default description for the response.',
      content: {}
    });
  });

  it('removes security sections at root and within methods', async () => {
    const result = await run(openAPIDoc);
    expect(result).not.toHaveProperty('security');
    expect(result.paths['/test']?.get).not.toHaveProperty('security');
  });
});
