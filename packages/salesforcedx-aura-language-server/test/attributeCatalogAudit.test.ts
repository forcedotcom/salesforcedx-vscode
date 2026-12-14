/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Array from 'effect/Array';
import * as Digest from 'effect/crypto/Digest';
import * as Effect from 'effect/Effect';
import { isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { attributeCatalog, type CatalogAttribute } from '../src/attributeCatalog';
import { attributeValueRule } from '../src/attributeValueSchemas';
import auditJson from './fixtures/attributeCatalogAudit.json';
import standard from '../src/resources/aura-standard.json';
import system from '../src/resources/transformed-aura-system.json';
import { catalogValidationReview } from './catalogValidationReview';

const encoder = new TextEncoder();

describe('complete catalog input regression guard', () => {
  it('has an explicit current disposition and reason for all 1,553 attributes', () => {
    expect(catalogValidationReview).toHaveLength(1553);
    expect(catalogValidationReview.filter(attribute => attribute.classification === 'review-required')).toEqual([]);
    expect(catalogValidationReview.every(attribute => attribute.reason.length > 0)).toBe(true);
    const counts = Object.fromEntries(
      Object.entries(Array.groupBy(catalogValidationReview, attribute => attribute.classification)).map(
        ([classification, attributes]) => [classification, attributes.length]
      )
    );
    expect(counts).toEqual({
      'type-schema': 483,
      conditional: 22,
      'intentionally-open': 728,
      'runtime-validation': 320
    });
  });
  it('accounts for every independently audited key, type and metadata fingerprint', () => {
    const audit = Schema.decodeUnknownSync(
      Schema.Record(
        Schema.String,
        Schema.Struct({
          reasons: Schema.Array(Schema.String),
          attributes: Schema.Array(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
          evidence: Schema.Record(Schema.String, Schema.Unknown)
        })
      )
    )(auditJson);
    const source = new Map<string, CatalogAttribute>(
      [...Object.entries(standard), ...Object.entries(system)].flatMap(([tag, metadata]) =>
        metadata.attributes.map(attribute => [`${tag}.${attribute.name}`, attribute] as const)
      )
    );
    const entries = Object.values(audit).flatMap(family => family.attributes);
    expect(entries).toHaveLength(1553);
    expect([...source.keys()].toSorted()).toEqual(entries.map(([key]) => key).toSorted());
    return Effect.runPromise(
      Effect.gen(function* () {
        const digest = yield* Digest.Digest;
        for (const family of Object.values(audit)) {
          expect(family.reasons.length).toBeGreaterThan(0);
          for (const [key, type, hash] of family.attributes) {
            expect(source.get(key)?.type, key).toBe(type);
            expect(
              yield* digest.digestHex(
                Digest.sha256,
                encoder.encode(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(source.get(key)))
              ),
              key
            ).toBe(hash);
          }
        }
        // Context-dependent domains are explicitly tested, not silently classified as open String/Object.
        const conditional = new Set([
          'lightning:dynamicIcon.option',
          'lightning:input.min',
          'lightning:input.max',
          'lightning:input.step',
          'lightning:input.value',
          'aura:attribute.default',
          'aura:set.value'
        ]);
        const missing = Object.entries(audit)
          .filter(([family]) => family.startsWith('missing-'))
          .flatMap(([, family]) =>
            family.attributes
              .filter(([key]) => {
                const separator = key.lastIndexOf('.');
                return (
                  !conditional.has(key) &&
                  isUndefined(attributeValueRule(key.slice(0, separator), key.slice(separator + 1)))
                );
              })
              .map(([key]) => key)
          );
        expect(missing).toEqual([]);
      }).pipe(Effect.withSpan('Test.catalogFingerprints'), Effect.provide(Digest.layerWebCrypto))
    );
  });
  it('requires an explicit constraint review whenever any attribute metadata changes', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        // Enum-looking prose is not enough: constraints can appear anywhere, including types/defaults/descriptions.
        // This guard supplements (never replaces) the property/family tests and the documented audit decisions.
        const digest = yield* Digest.Digest;
        expect(
          yield* digest.digestHex(
            Digest.sha256,
            encoder.encode(yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({ standard, system }))
          )
        ).toBe('8ce7bb76550b3de313124eb37b49f0e4d626549ede7950d43af04c46428fb9ef');
      }).pipe(Effect.withSpan('Test.catalogDigest'), Effect.provide(Digest.layerWebCrypto))
    ));
  it('inventories every type, including empty and non-scalar type spellings', () => {
    const attributes = [...Object.values(standard), ...Object.values(system)].flatMap<CatalogAttribute>(
      metadata => metadata.attributes
    );
    expect(attributes).toHaveLength(1553);
    expect([...new Set(attributes.map(attribute => attribute.type))].toSorted()).toEqual([
      '',
      'Boolean',
      'Component',
      'Event',
      'String',
      'action',
      'boolean',
      'component[]',
      'componentdefref[]',
      'date',
      'decimal',
      'integer',
      'list',
      'map',
      'object',
      'object[]',
      'sobject',
      'string',
      'string[]'
    ]);
  });
  it('preserves every source attribute, including aura:component.body, while correcting proven vendor types', () => {
    const attributes = Object.entries(attributeCatalog).flatMap(([tag, metadata]) =>
      metadata.attributes.map(attribute => `${tag}.${attribute.name}`)
    );
    expect(attributes).toHaveLength(1553);
    expect(new Set(attributes).size).toBe(1553);
    expect(attributes).toContain('aura:component.body');
    ['messageWhenRangeOverflow', 'messageWhenRangeUnderflow', 'messageWhenValueMissing'].forEach(name => {
      expect(
        attributeCatalog['lightning:dualListbox'].attributes.find(attribute => attribute.name === name)
      ).toMatchObject({
        type: 'string',
        description: expect.stringContaining('aura-dual-listbox.html')
      });
    });
  });
});
