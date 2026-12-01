/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Encoding from 'effect/Encoding';
import { decodeProductionEvidence } from './captureProductionEvidence.mts';

const chunk = (index: number, count: number, text: string, runId = 'a') =>
  `timestamp=2026-12-01 level=INFO message=AURA_PRODUCTION_EVIDENCE_CHUNK_${runId}_${index}_${count} message="${text}"`;

it('reassembles out-of-order chunks and duplicate browser-console forwarding byte for byte', () => {
  const text = JSON.stringify({
    workspaceUri: 'file:///workspace',
    checks: { generated: true },
    source: 'x'.repeat(30_000)
  });
  const encoded = Encoding.encodeBase64(text);
  const lines = [
    chunk(2, 3, encoded.slice(24_000)),
    chunk(0, 3, encoded.slice(0, 12_000)),
    chunk(1, 3, encoded.slice(12_000, 24_000))
  ];
  expect(Effect.runSync(decodeProductionEvidence([...lines, ...lines].join('\n')))).toEqual([
    { kind: 'EVIDENCE', text }
  ]);
});

it.each([
  ['missing chunk', [chunk(0, 2, 'e30=')]],
  ['conflicting duplicate', [chunk(0, 1, 'e30='), chunk(0, 1, 'e3g=')]],
  ['conflicting count', [chunk(0, 1, 'e30='), chunk(0, 2, 'e30=')]],
  ['invalid index', [chunk(1, 1, 'e30=')]],
  ['mixed runs', [chunk(0, 2, 'e30=', 'a'), chunk(1, 2, 'e30=', 'b')]]
])('rejects %s instead of capturing partial or mixed evidence', (_name, lines) => {
  expect(() => Effect.runSync(decodeProductionEvidence(lines.join('\n')))).toThrow('Incomplete or conflicting');
});

it('preserves legacy captures and separate complete runs', () => {
  const text = '{"workspaceUri":"memfs:/workspace"}';
  const encoded = Encoding.encodeBase64(text);
  const log = [
    `message=AURA_PRODUCTION_OFF message=${encoded}`,
    chunk(0, 1, encoded, 'a'),
    chunk(0, 1, encoded, 'b')
  ].join('\n');
  expect(Effect.runSync(decodeProductionEvidence(log))).toEqual([
    { kind: 'OFF', text },
    { kind: 'EVIDENCE', text },
    { kind: 'EVIDENCE', text }
  ]);
});

it('rejects a log with no production evidence', () => {
  expect(() => Effect.runSync(decodeProductionEvidence('Extension host exited with code 0'))).toThrow(
    'No production evidence'
  );
});
