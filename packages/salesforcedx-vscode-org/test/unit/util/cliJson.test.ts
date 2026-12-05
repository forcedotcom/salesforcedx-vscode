/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { decodeTaggedCliResponse } from '../../../src/util/cliJson';

class CliParseError extends Schema.TaggedError<CliParseError>()('CliParseError', { message: Schema.String }) {}

const CliResponse = Schema.Union([
  Schema.TaggedStruct('Success', { status: Schema.Literal(0), result: Schema.JsonObject }),
  Schema.TaggedStruct('Failure', { status: Schema.Number, message: Schema.String })
]);
const parseError = new CliParseError({ message: 'Failed to parse CLI response' });
const decodeResponse = decodeTaggedCliResponse(CliResponse, raw => (raw.status === 0 ? 'Success' : 'Failure'))(
  () => parseError
);

describe('decodeTaggedCliResponse', () => {
  it('preserves nested JSON objects, arrays, and scalar values while injecting the discriminant', async () => {
    const response = {
      status: 0,
      result: {
        org: { username: 'user@example.com', active: true, details: { count: 2, description: null } },
        values: [1, 'two', false, null, { nested: ['three', { enabled: true }] }],
        emptyObject: {},
        emptyArray: []
      }
    };

    await expect(decodeResponse(JSON.stringify(response)).pipe(Effect.runPromise)).resolves.toEqual({
      ...response,
      _tag: 'Success'
    });
  });

  it('extracts the JSON candidate from surrounding CLI output', async () => {
    const response = { status: 0, result: { username: 'user@example.com' } };

    await expect(
      decodeResponse(`Warning: org expires soon\n${JSON.stringify(response)}\nCLI notice`).pipe(Effect.runPromise)
    ).resolves.toEqual({ ...response, _tag: 'Success' });
  });

  it('derives the failure discriminant from status rather than trusting an incoming tag', async () => {
    await expect(
      decodeResponse('{"_tag":"Success","status":68,"message":"No default environment found"}').pipe(Effect.runPromise)
    ).resolves.toEqual({ _tag: 'Failure', status: 68, message: 'No default environment found' });
  });

  it.each(['', 'not JSON', '{"status":0,', '{"status":0,"result":}', '{"status":0,"result":{},}'])(
    'maps malformed JSON %p to the caller error',
    async stdout => {
      await expect(decodeResponse(stdout).pipe(Effect.flip, Effect.runPromise)).resolves.toBe(parseError);
    }
  );

  it.each(['null', '42', 'true', '"text"', '[]', '[1,"two",null]', '[{"status":0,"result":{}}]'])(
    'maps non-object top-level JSON %p to the caller error',
    async stdout => {
      await expect(decodeResponse(stdout).pipe(Effect.flip, Effect.runPromise)).resolves.toBe(parseError);
    }
  );

  it.each(['{}', '{"status":0}', '{"status":0,"result":[]}', '{"status":1,"message":42}'])(
    'maps invalid response shape %p to the caller error',
    async stdout => {
      await expect(decodeResponse(stdout).pipe(Effect.flip, Effect.runPromise)).resolves.toBe(parseError);
    }
  );
});
