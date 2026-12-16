/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const compare = (left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right));
const sortedEntries = object => Object.entries(object).sort(([left], [right]) => left.localeCompare(right));

// Compare validation keywords, not definition allocation, metadata, or key/union ordering.
const normalizeSchema = (schema, root) => {
  if (Array.isArray(schema)) return schema.map(value => normalizeSchema(value, root));
  if (typeof schema !== 'object' || schema === null) return schema;
  if (schema.$ref) {
    return normalizeSchema(
      schema.$ref
        .split('/')
        .slice(1)
        .reduce((value, key) => value[key], root),
      root
    );
  }
  return Object.fromEntries(
    sortedEntries(schema).flatMap(([key, value]) => {
      if (['$schema', '$defs', '$id', 'title', 'description'].includes(key)) return [];
      if (key === 'required') return value.length === 0 ? [] : [[key, value.toSorted()]];
      if (key === 'enum') return [[key, value.toSorted(compare)]];
      if (key === 'properties') {
        return Object.keys(value).length === 0
          ? []
          : [
              [
                key,
                Object.fromEntries(sortedEntries(value).map(([name, field]) => [name, normalizeSchema(field, root)]))
              ]
            ];
      }
      if (key === 'anyOf') {
        return [
          [
            key,
            value
              .map(member => normalizeSchema(member, root))
              .flatMap(member => member.anyOf ?? [member])
              .toSorted(compare)
          ]
        ];
      }
      const normalized = normalizeSchema(value, root);
      if (
        key === 'additionalProperties' &&
        (normalized === true || (typeof normalized === 'object' && Object.keys(normalized).length === 0))
      )
        return [];
      return [[key, normalized]];
    })
  );
};

export const publicApiSchemaHash = schema =>
  createHash('sha256')
    .update(JSON.stringify(normalizeSchema(schema, schema)))
    .digest('hex');

// Effect V4 validation tightens Salesforce IDs and coverage counts from the develop contract.
// Salesforce ID suffixes are uppercase-alphanumeric only, in both wire and public schemas.
// Develop's streamed testing contract adds Preparing, optional method names for
// class-level failures, and optional ApexTestRunResult references on queue items.
// Holding is a queue-item status only; run statuses match the Tooling literals.
// Progress statuses are Tooling statuses; computed Passed/Skipped outcomes belong only to results.
// LogUser.attributes retains the develop contract's arbitrary values, not only strings.
// TestLevel matches the five Tooling literals; TestCategory is now a root type.
// Test requests accept three async Tooling levels or only RunSpecifiedTests for sync.
// ApexExecuteOptions/ExecuteAnonymousOptions gain optional debugLevel/debugCategories (W-24126996).
// DebugCategory categories gain Data_access from @salesforce/effect-schemas apex LogCategory (W-24126996).
assert.equal(
  publicApiSchemaHash(JSON.parse(readFileSync(new URL('../schemas/public-api.schema.json', import.meta.url), 'utf8'))),
  '1c275f905c50751acfa2cabe3b748c8b5abeb3b4d93e678aaf82bfe7c7d5ae55',
  'Apex public JSON validation changed from the checked-in contract'
);
