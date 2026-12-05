/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { AuraMarkupConfigurationSchema } from '../src/configuration';

describe('client namespace-root URI schema', () => {
  it.each([
    'file:///project/components',
    'file://server/share/components/',
    'file:///project/A%20B/components',
    'memfs://host/project/components',
    'custom+provider://authority/components/a%23b',
    'custom:/components',
    'memfs://host/'
  ])('retains the original absolute hierarchical URI string: %s', uri => {
    const configuration = { auraNamespaceRoots: [{ uri, namespace: 'aura' }] };
    expect(Schema.decodeUnknownResult(AuraMarkupConfigurationSchema)(configuration)).toEqual(
      Result.succeed(configuration)
    );
  });

  it.each([
    'file:////foo',
    'memfs:////foo',
    'components/aura',
    '/project/components',
    'urn:components',
    'file:relative',
    'memfs://host/components?query',
    'memfs://host/components#fragment'
  ])('returns a SchemaError instead of throwing for %s', uri => {
    const result = Schema.decodeUnknownResult(AuraMarkupConfigurationSchema)({
      auraNamespaceRoots: [{ uri, namespace: 'c' }]
    });
    expect(result).toMatchObject({ _tag: 'Failure', failure: { _tag: 'SchemaError' } });
  });
});
