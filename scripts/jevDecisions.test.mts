/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Effect from 'effect/Effect';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import { expect, it, vi } from 'vitest';
import { decisionResponse } from '../test/ciAiFixtures.mts';
import { jevDecisions } from './shared/jevDecisions.mts';

it.each([undefined, '', 'password', 'pässwörd:密碼🔐'])('preserves Basic auth for password %j', async password => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
    decisionResponse({
      answers: { decision: { type: 'choice', choice: 'yes', confidence: 1, probabilities: { yes: 1 } } }
    })
  );
  const answers = await jevDecisions({
    state: 'Choose yes',
    questions: { decision: { type: 'choice', instructions: 'Choose yes', criteria: { yes: 'Accept' } } }
  }).pipe(
    Effect.provideService(FetchHttpClient.Fetch, fetch),
    Effect.provide(
      ConfigProvider.layer(ConfigProvider.fromEnvRecord(password === undefined ? {} : { OPENCODE_PASSWORD: password }))
    ),
    Effect.runPromise
  );

  expect(answers).toEqual(['yes']);
  expect(fetch).toHaveBeenCalledOnce();
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get('authorization')).toBe(
    password ? `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` : null
  );
});
