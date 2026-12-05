/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { OrgId } from '@salesforce/vscode-services/v2';
import * as Digest from 'effect/crypto/Digest';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { ConnectionHost } from '../../../src/core/connectionHost.js';
import { setWebUserId } from '../../../src/core/connectionTelemetry.js';

it.each([
  ['empty', '', '8008e149ee18b1355f930ee10bb18db9498aaff93a252f768902eb8c2d328eeb'],
  ['ASCII', '005000000000001', 'fd084eb9b58a105ff8616fa3ed44e065984421fefb599d8c8ab7e5eb4ddbc683'],
  ['Unicode', '用户-é-🚀', '6e4bcd4a28b9a0e435651a2011775e02042657e860f452e03271420a623af6c6']
])('hashes and persists an %s user ID as UTF-8 SHA-256 lowercase hex', async (_name, userId, expected) => {
  const update = vi.fn().mockResolvedValue(undefined);
  const host = Layer.succeed(ConnectionHost, {
    globalState: { get: vi.fn(), update, keys: () => [], setKeysForSync: vi.fn() },
    messages: {
      expired: 'Access token expired.',
      expiredDetail: 'Please log in again.',
      login: 'Login',
      refreshFailed: 'Unable to refresh access token.',
      orgChanged: orgId => `Org changed: ${orgId}`
    }
  });
  const result = await setWebUserId(Schema.decodeUnknownSync(OrgId)('00D000000000001'), userId).pipe(
    Effect.provide(Layer.merge(host, Digest.layerWebCrypto)),
    Effect.runPromise
  );

  expect(result).toBe(expected);
  expect(update).toHaveBeenCalledExactlyOnceWith('telemetryWebUserId', expected);
});
