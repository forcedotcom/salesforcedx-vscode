/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Encoding from 'effect/encoding/Base64';
import { decodeProductionEvidence } from './captureProductionEvidence.mts';

const chunk = (index: number, count: number, text: string, runId = 'a') =>
  `timestamp=2026-12-01 level=INFO message=AURA_PRODUCTION_EVIDENCE_CHUNK_${runId}_${index}_${count} message="${text}"`;

it.each(['EVIDENCE', 'OFF', 'COMMANDS'])('captures %s from native Effect 4 pretty logs', kind => {
  const text = '{"workspaceUri":"memfs:/workspace","checks":{"typed":true}}';
  const encoded = Encoding.encode(text);
  const log = `[21:52:49.319] INFO (#1): AURA_PRODUCTION_${kind}_CHUNK_1b43db6ead9d19_0_1 ${encoded}`;
  expect(decodeProductionEvidence(log).pipe(Effect.runSync)).toEqual([{ kind, text }]);
});

it('reassembles out-of-order chunks and duplicate browser-console forwarding byte for byte', () => {
  const text = JSON.stringify({
    workspaceUri: 'file:///workspace',
    checks: { generated: true },
    source: 'x'.repeat(30_000)
  });
  const encoded = Encoding.encode(text);
  const lines = [
    chunk(2, 3, encoded.slice(24_000)),
    chunk(0, 3, encoded.slice(0, 12_000)),
    chunk(1, 3, encoded.slice(12_000, 24_000))
  ];
  expect(decodeProductionEvidence([...lines, ...lines].join('\n')).pipe(Effect.runSync)).toEqual([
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
  expect(() => decodeProductionEvidence(lines.join('\n')).pipe(Effect.runSync)).toThrow('Incomplete or conflicting');
});

it('preserves legacy captures and separate complete runs', () => {
  const text = '{"workspaceUri":"memfs:/workspace"}';
  const encoded = Encoding.encode(text);
  const log = [
    `message=AURA_PRODUCTION_OFF message=${encoded}`,
    chunk(0, 1, encoded, 'a'),
    chunk(0, 1, encoded, 'b')
  ].join('\n');
  expect(decodeProductionEvidence(log).pipe(Effect.runSync)).toEqual([
    { kind: 'OFF', text },
    { kind: 'EVIDENCE', text },
    { kind: 'EVIDENCE', text }
  ]);
});

it('rejects a log with no production evidence', () => {
  expect(() => decodeProductionEvidence('Extension host exited with code 0').pipe(Effect.runSync)).toThrow(
    'No production evidence'
  );
});
