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
import { buildAsyncPayload, getLogRecords, listLogs, streamLogs } from '../out/src/effect/index.js';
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
const allowsNull = field =>
  field.type === 'null' || field.anyOf?.some(allowsNull) === true || field.oneOf?.some(allowsNull) === true;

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
// ApexLogGetOptions accepts a bounded date range (W-23060116).
// Both test payload builders accept an optional Apex failure limit (W-23060123).
assert.equal(
  publicApiSchemaHash(schema),
  '786e96626cd5f0728a6e7ca3acc9324b04a5e9caf2c1c85d1ec2fda996c2af63',
  'Apex public JSON validation changed from the checked-in contract'
);
for (const [definition, fields] of [
  [
    schema.$defs.BuildAsyncPayloadOptions,
    ['tests', 'classNames', 'category', 'skipCodeCoverage', 'maxFailedTests', 'suiteNames']
  ],
  [schema.$defs.BuildSyncPayloadOptions, ['tests', 'classNames', 'category', 'skipCodeCoverage', 'maxFailedTests']]
]) {
  for (const field of fields) assert.equal(allowsNull(definition.properties[field]), false, `${field} must omit null`);
}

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
for (const field of ['tests', 'classNames', 'category', 'skipCodeCoverage', 'maxFailedTests', 'suiteNames']) {
  await assert.rejects(Effect.runPromise(buildAsyncPayload(connection, { testLevel: 'RunLocalTests', [field]: null })));
}
assert.deepEqual(await Effect.runPromise(getLogRecords(connection)), [toolingLog]);
assert.deepEqual(await new LogService(connection).getLogRecords(), [toolingLog]);
process.env.TZ = 'America/Los_Angeles';
assert.deepEqual(await new LogService(connection).getLogRecords(undefined, { localStartTime: true }), [
  { ...toolingLog, StartTime: '2026-10-23T05:00:00.000-07:00' }
]);
assert.deepEqual(await Effect.runPromise(listLogs(connection)), [toolingLog]);
assert.deepEqual(
  await streamLogs(connection, { schedule: Schedule.recurs(0) }).pipe(Stream.runCollect, Effect.runPromise),
  [{ _tag: 'Log', log: toolingLog, body: 'body' }]
);

const secondLog = { ...toolingLog, Id: '07L000000000002AAA' };
const rangeService = new LogService({
  tooling: {
    query: async soql => {
      assert.match(
        soql,
        /WHERE StartTime >= 2026-10-23T11:00:00.000Z AND StartTime <= 2026-10-23T12:00:00.000Z ORDER BY StartTime DESC, Id DESC$/
      );
      return { done: false, totalSize: 2, records: [toolingLog], nextRecordsUrl: '/next' };
    },
    queryMore: async url => {
      assert.equal(url, '/next');
      return { done: true, totalSize: 2, records: [secondLog] };
    }
  },
  request: async ({ url }) => url
});
assert.deepEqual(
  await rangeService.getLogs({
    dateRange: { startTimeAfter: '2026-10-23T04:00:00-07:00', startTimeBefore: toolingLog.StartTime }
  }),
  [toolingLog, secondLog].map(({ Id }) => ({ log: `/tooling/sobjects/ApexLog/${Id}/Body` }))
);
