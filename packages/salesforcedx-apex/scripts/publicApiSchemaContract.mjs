/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import * as Stream from 'effect/Stream';
import { getLogRecords, listLogs, streamLogs } from '../out/src/effect/index.js';
import { LogService } from '../out/src/index.js';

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

const schema = JSON.parse(readFileSync(new URL('../schemas/public-api.schema.json', import.meta.url), 'utf8'));
const { ApexExecuteOptions, ExecuteAnonymousOptions, ExecuteAnonymousOutcome } = schema.$defs;
assert.deepEqual(normalizeSchema(ApexExecuteOptions, schema), normalizeSchema(ExecuteAnonymousOptions, schema));
assert.deepEqual(ExecuteAnonymousOutcome, {
  type: 'object',
  properties: {
    compiled: { type: 'boolean', enum: [true] },
    success: { type: 'boolean', enum: [true] },
    logBody: { type: 'string' }
  },
  required: ['compiled', 'success'],
  additionalProperties: false
});

// Effect V4 validation tightens Salesforce IDs and coverage counts from the develop contract.
// Salesforce ID suffixes are uppercase-alphanumeric only, in both wire and public schemas.
// Develop's streamed testing contract adds Preparing, optional method names for
// class-level failures, and optional ApexTestRunResult references on queue items.
// Holding is a queue-item status only; run statuses match the Tooling literals.
// Progress statuses are Tooling statuses; computed Passed/Skipped outcomes belong only to results.
// Formatted results preserve Preparing when the snapshot already has passing tests.
// LogUser.attributes retains the develop contract's arbitrary values, not only strings.
// LogRecord.attributes exposes the top-level Tooling metadata with the same value contract.
// TestLevel matches the five Tooling literals; TestCategory is now a root type.
// Test requests accept three async Tooling levels or only RunSpecifiedTests for sync.
// ApexExecuteOptions/ExecuteAnonymousOptions gain optional debugLevel/debugCategories (W-24126996).
// DebugCategory categories gain Data_access from @salesforce/effect-schemas apex LogCategory (W-24126996).
// ExecuteAnonymousOutcome describes success without SOAP line/column sentinels.
// Flow test results include optional per-test and run-level coverage (W-25373757).
// Coverage page schemas use QueryEnvelope and require a continuation URL when done is false (W-25391099).
// Aggregate coverage records retain Salesforce's optional Coverage.namespace for namespaced component recognition.
assert.equal(
  publicApiSchemaHash(schema),
  'cba0c550ad415bb3ebdc85f7082daa819e6eb2e23122833f125900c34312f394',
  'Apex public JSON validation changed from the checked-in contract'
);

const toolingLog = {
  Id: '07L000000000001AAA',
  LogUserId: '0053t000007OxppAAC',
  attributes: { type: 'ApexLog', extra: { archived: false } },
  LogLength: 10,
  LogUser: { Name: 'Test User', attributes: { type: 'User' } },
  StartTime: '2026-10-23T12:00:00.000Z',
  Status: 'Success'
};
const connection = {
  tooling: { query: async () => ({ done: true, totalSize: 1, records: [toolingLog] }) },
  request: async () => 'body'
};
assert.deepEqual(await Effect.runPromise(getLogRecords(connection)), [toolingLog]);
assert.deepEqual(await new LogService(connection).getLogRecords(), [toolingLog]);
assert.deepEqual(await Effect.runPromise(listLogs(connection)), [toolingLog]);
assert.deepEqual(
  await streamLogs(connection, { schedule: Schedule.recurs(0) }).pipe(Stream.runCollect, Effect.runPromise),
  [{ _tag: 'Log', log: toolingLog, body: 'body' }]
);
