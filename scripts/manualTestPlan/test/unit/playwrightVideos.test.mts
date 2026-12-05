/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeServices from '@effect/platform-node/NodeServices';
import { Effect, Stream } from 'effect';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import { collectLane, readZipEntries, VideoArchiveError } from '../../playwrightVideos.mts';

const SPEC = 'packages/salesforcedx-vscode-apex-log/test/playwright/specs/executeAnonymous.headless.spec.ts';
const CONTENT = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, ...Buffer.from('webm-final-video')]);
const createSha1 = (content: Buffer) => createHash('sha1').update(content).digest('hex');
const ATTACHMENT = `data/${createSha1(CONTENT)}.webm`;

const zipBytes = (
  files: readonly { readonly name: string; readonly content: Buffer | string }[],
  options: { readonly store?: boolean; readonly descriptor?: boolean } = {}
) => {
  const localHeaders: Buffer[] = [];
  const centralHeaders: Buffer[] = [];
  let localOffset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const content = Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content);
    const compressed = options.store ? content : deflateRawSync(content);
    const flags = 0x8_00 | (options.descriptor ? 8 : 0);
    const method = options.store ? 0 : 8;
    const checksum = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(options.descriptor ? 0 : checksum, 14);
    local.writeUInt32LE(options.descriptor ? 0 : compressed.length, 18);
    local.writeUInt32LE(options.descriptor ? 0 : content.length, 22);
    local.writeUInt16LE(name.length, 26);
    localHeaders.push(local, name, compressed);
    const descriptor = Buffer.alloc(options.descriptor ? 16 : 0);
    if (options.descriptor) {
      descriptor.writeUInt32LE(0x08_07_4b_50, 0);
      descriptor.writeUInt32LE(checksum, 4);
      descriptor.writeUInt32LE(compressed.length, 8);
      descriptor.writeUInt32LE(content.length, 12);
      localHeaders.push(descriptor);
    }

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02_01_4b_50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((0o10_0644 << 16) >>> 0, 38);
    central.writeUInt32LE(localOffset, 42);
    centralHeaders.push(central, name);
    localOffset += local.length + name.length + compressed.length + descriptor.length;
  }
  const centralDirectory = Buffer.concat(centralHeaders);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localHeaders, centralDirectory, end]);
};

const result = (
  status = 'passed',
  retry = 0,
  path: string | undefined = ATTACHMENT,
  timestamp = '2026-11-01T01:00:00Z'
) => ({
  status,
  retry,
  startTime: timestamp,
  attachments: path === undefined ? [] : [{ name: 'video', contentType: 'video/webm', path }]
});

const reportBytes = (
  options: {
    readonly tests?: readonly object[];
    readonly sha?: string;
    readonly fileName?: string;
    readonly attachments?: readonly { readonly name: string; readonly content: Buffer | string }[];
    readonly summary?: unknown;
    readonly metadataFiles?: Parameters<typeof zipBytes>[0];
    readonly html?: string;
  } = {}
) => {
  const summary = options.summary ?? {
    metadata: { ci: { commitHash: options.sha ?? 'head' } },
    files: [{ fileName: options.fileName ?? 'executeAnonymous.headless.spec.ts', fileId: '123' }]
  };
  const metadata = zipBytes(
    options.metadataFiles ?? [
      { name: 'report.json', content: JSON.stringify(summary) },
      {
        name: '123.json',
        content: JSON.stringify({
          tests: options.tests ?? [
            {
              testId: 'test-123',
              title: 'Execute Anonymous',
              projectName: 'chromium',
              outcome: 'expected',
              results: [result()]
            }
          ]
        })
      }
    ]
  );
  const html =
    options.html ??
    `<template id="playwrightReportBase64">data:application/zip;base64,${metadata.toString('base64')}</template>`;
  return zipBytes([
    { name: 'index.html', content: html },
    ...(options.attachments ?? [{ name: ATTACHMENT, content: CONTENT }])
  ]);
};

const run = (pairs: readonly { readonly report: string; readonly results: string }[], output: string, sha = 'head') =>
  collectLane(pairs, SPEC, sha, output).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

const savePair = (
  directory: string,
  id: string,
  report: Buffer,
  results = zipBytes([{ name: 'truncated-unrelated-name/video.webm', content: CONTENT }])
) => {
  const reportPath = join(directory, `${id}-report.zip`);
  const resultsPath = join(directory, `${id}-results.zip`);
  writeFileSync(reportPath, report);
  writeFileSync(resultsPath, results);
  return { report: reportPath, results: resultsPath };
};

test('matches the requested spec and video bytes, not archive filenames', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const [video] = await run([savePair(directory, 'one', reportBytes())], directory);
  assert.ok(video);
  assert.deepEqual(readFileSync(video.path), CONTENT);
  assert.equal(video.path, join(directory, `${createHash('sha256').update(CONTENT).digest('hex')}.webm`));
  assert.equal(video.title, 'Execute Anonymous');
});

test('collects custom recordings by content type rather than attachment name', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const tests = [
    {
      testId: 'test-flow',
      title: 'Trace Flags CRUD',
      projectName: 'chromium',
      outcome: 'expected',
      results: [
        {
          ...result(),
          attachments: [
            { name: 'flow', contentType: 'video/webm', path: ATTACHMENT },
            { name: 'video', contentType: 'text/plain', path: 'not-a-video.txt' }
          ]
        }
      ]
    }
  ];
  const videos = await run([savePair(directory, 'flow', reportBytes({ tests }))], directory);
  assert.equal(videos.length, 1);
  assert.deepEqual(readFileSync(videos[0].path), CONTENT);
});

test('uses only the final successful attempt', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const tests = [
    {
      testId: 'test-123',
      title: 'Execute Anonymous',
      projectName: 'chromium',
      outcome: 'flaky',
      results: [result('failed'), result('passed', 1)]
    }
  ];
  const [video] = await run([savePair(directory, 'flaky', reportBytes({ tests }))], directory);
  assert.equal(video?.retry, 1);
  for (const { outcome, final } of [
    { outcome: 'unexpected', final: result('failed', 1) },
    { outcome: 'skipped', final: result('skipped') },
    { outcome: 'unexpected', final: result('timedOut') }
  ]) {
    const report = reportBytes({ tests: [{ ...tests[0], outcome, results: [final] }] });
    assert.deepEqual(await run([savePair(directory, `${outcome}-${final.status}`, report)], directory), []);
  }
});

test('merges reruns before filtering final status and never guesses missing videos', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const passing = reportBytes();
  const omitted = reportBytes({ fileName: 'another.spec.ts' });
  assert.equal(
    (await run([savePair(directory, 'first', passing), savePair(directory, 'omitted', omitted)], directory)).length,
    1
  );

  const laterFailure = reportBytes({
    tests: [
      {
        testId: 'test-123',
        title: 'Execute Anonymous',
        projectName: 'chromium',
        outcome: 'unexpected',
        results: [result('failed', 1, ATTACHMENT, '2026-11-01T02:00:00Z')]
      }
    ]
  });
  assert.deepEqual(
    await run(
      [savePair(directory, 'first-again', passing), savePair(directory, 'later-failure', laterFailure)],
      directory
    ),
    []
  );

  await assert.rejects(
    run(
      [
        savePair(
          directory,
          'missing',
          reportBytes(),
          zipBytes([{ name: 'matching-spec-name/video.webm', content: 'different' }])
        )
      ],
      directory
    ),
    /Missing test-results video/
  );
});

test('rejects a report for a different commit and a missing report video', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  await assert.rejects(run([savePair(directory, 'sha', reportBytes({ sha: 'other' }))], directory), /SHA/);
  await assert.rejects(
    run(
      [
        savePair(
          directory,
          'path',
          reportBytes({
            tests: [
              {
                testId: 'test-123',
                title: 'Execute Anonymous',
                projectName: 'chromium',
                outcome: 'expected',
                results: [result('passed', 0, '../secret.webm')]
              }
            ]
          })
        )
      ],
      directory
    ),
    /Missing Playwright report video/
  );
});

test('strict ZIP filename validation rejects traversal and backslashes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const [index, name] of ['../outside.webm', '/outside.webm', 'C:/outside.webm', 'test\\outside.webm'].entries()) {
    await assert.rejects(
      run([savePair(directory, `unsafe-${index}`, reportBytes(), zipBytes([{ name, content: CONTENT }]))], directory),
      /Unsafe|invalid|absolute|relative/
    );
  }
});

test(
  'reads a real Playwright HTML report with nested ZIP metadata and binary attachments',
  { timeout: 30_000 },
  async t => {
    const directory = mkdtempSync(join(tmpdir(), 'playwright-real-report-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const content = Buffer.from(Array.from({ length: 128 * 1024 }, (_, index) => index % 256));
    const recording = join(directory, 'recording.webm');
    writeFileSync(recording, content);
    writeFileSync(
      join(directory, 'real.spec.mjs'),
      `
    import { test } from ${JSON.stringify(fileURLToPath(import.meta.resolve('@playwright/test')))};
    test('real report recording', async ({}, testInfo) => {
      await testInfo.attach('recording', { path: ${JSON.stringify(recording)}, contentType: 'video/webm' });
    });
  `
    );
    writeFileSync(
      join(directory, 'playwright.config.mjs'),
      `
    export default {
      testDir: '.', testMatch: 'real.spec.mjs', workers: 1,
      metadata: { ci: { commitHash: 'head' } },
      projects: [{ name: 'chromium' }],
      reporter: [['html', { outputFolder: 'report', open: 'never' }]]
    };
  `
    );
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL('cli.js', import.meta.resolve('playwright/package.json'))),
        'test',
        '--config',
        join(directory, 'playwright.config.mjs')
      ],
      { cwd: directory, timeout: 25_000 }
    );
    const report = join(directory, 'report');
    const attachments = readdirSync(join(report, 'data')).map(name => ({
      name: `data/${name}`,
      content: readFileSync(join(report, 'data', name))
    }));
    const pair = savePair(
      directory,
      'real',
      zipBytes([...attachments, { name: 'index.html', content: readFileSync(join(report, 'index.html')) }], {
        descriptor: true
      }),
      zipBytes(
        [
          { name: 'unrelated.txt', content: 'ignored' },
          { name: 'renamed/video.webm', content }
        ],
        { store: true }
      )
    );
    const [video] = await collectLane([pair], 'test/real.spec.mjs', 'head', directory).pipe(
      Effect.provide(NodeServices.layer),
      Effect.runPromise
    );
    assert.equal(video?.title, 'real report recording');
    assert.equal(video.project, 'chromium');
    assert.deepEqual(readFileSync(video.path), content);
  }
);

test('selects exact members regardless of ZIP order and reuses shared attachments', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const tests = ['first', 'second'].map(testId => ({
    testId,
    title: testId,
    projectName: 'chromium',
    outcome: 'expected',
    results: [result()]
  }));
  const report = reportBytes({
    tests,
    attachments: [
      { name: `${ATTACHMENT}.other`, content: 'not selected' },
      { name: ATTACHMENT, content: CONTENT }
    ]
  });
  const videos = await run(
    [
      savePair(
        directory,
        'shared',
        report,
        zipBytes(
          [
            { name: 'decoy.webm', content: 'not selected' },
            { name: 'nested/video.webm', content: CONTENT },
            { name: 'after.txt', content: 'still consumed' }
          ],
          { descriptor: true }
        )
      )
    ],
    directory
  );
  assert.deepEqual(
    videos.map(video => video.title),
    ['first', 'second']
  );
  assert.equal(videos[0].path, videos[1].path);
  assert.deepEqual(readFileSync(videos[0].path), CONTENT);
});

test('rejects missing metadata members, malformed JSON and invalid report schemas', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const summary = {
    metadata: { ci: { commitHash: 'head' } },
    files: [{ fileName: 'executeAnonymous.headless.spec.ts', fileId: '123' }]
  };
  const cases = [
    { bytes: Buffer.from('not a zip'), message: /Invalid ZIP archive/ },
    { bytes: zipBytes([]), message: /Missing ZIP member: index.html/ },
    {
      bytes: reportBytes({ html: '<html>no metadata</html>' }),
      message: /Missing or invalid Playwright report metadata/
    },
    { bytes: reportBytes({ metadataFiles: [] }), message: /Missing ZIP member: report.json/ },
    { bytes: reportBytes({ metadataFiles: [{ name: 'report.json', content: '{broken' }] }), message: /JSON/ },
    { bytes: reportBytes({ summary: { metadata: { ci: { commitHash: 42 } }, files: [] } }), message: /commitHash/ },
    {
      bytes: reportBytes({ metadataFiles: [{ name: 'report.json', content: JSON.stringify(summary) }] }),
      message: /Missing ZIP member: 123.json/
    },
    { bytes: reportBytes({ tests: [{ testId: 42 }] }), message: /testId/ }
  ];
  for (const [index, { bytes, message }] of cases.entries()) {
    await assert.rejects(run([savePair(directory, `invalid-${index}`, bytes)], directory), {
      _tag: 'VideoArchiveError',
      message
    });
  }
});

test('does not guess when a spec is missing or ambiguous, and normalizes report spec separators', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const files = [
    { fileName: 'executeAnonymous.headless.spec.ts', fileId: '123' },
    { fileName: 'specs/executeAnonymous.headless.spec.ts', fileId: '456' }
  ];
  assert.deepEqual(
    await run(
      [
        savePair(
          directory,
          'ambiguous',
          reportBytes({
            summary: {
              metadata: { ci: { commitHash: 'head' } },
              files
            }
          })
        )
      ],
      directory
    ),
    []
  );
  assert.deepEqual(
    await run([savePair(directory, 'missing-spec', reportBytes({ fileName: 'other.spec.ts' }))], directory),
    []
  );
  assert.equal(
    (
      await run(
        [savePair(directory, 'windows-spec', reportBytes({ fileName: 'specs\\executeAnonymous.headless.spec.ts' }))],
        directory
      )
    ).length,
    1
  );
});

test('rejects corrupt, truncated and size-mismatched bodies as VideoArchiveError', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'playwright-videos-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const checksum = zipBytes([{ name: 'video.webm', content: CONTENT }]);
  checksum.writeUInt32LE(0, 14);
  const size = zipBytes([{ name: 'video.webm', content: CONTENT }]);
  size.writeUInt32LE(CONTENT.length - 1, 22);
  const truncated = zipBytes([{ name: 'video.webm', content: CONTENT }]).subarray(0, 45);
  for (const [index, bytes] of [checksum, size, truncated].entries()) {
    await assert.rejects(run([savePair(directory, `corrupt-${index}`, reportBytes(), bytes)], directory), {
      _tag: 'VideoArchiveError',
      message: /Invalid ZIP archive/
    });
  }
});

test('rejects archives truncated after a complete member as VideoArchiveError', async t => {
  const archive = zipBytes([{ name: 'index.html', content: CONTENT }]);
  const end = archive.length - 22;
  const central = archive.readUInt32LE(end + 16);
  for (const [name, length] of [
    ['after member', central],
    ['after central signature', central + 4],
    ['inside central header', central + 45],
    ['before end record', end],
    ['inside end record', archive.length - 1]
  ] as const) {
    await t.test(name, async () => {
      await assert.rejects(
        readZipEntries((_path, body) => body.pipe(Stream.runDrain))(archive.subarray(0, length)).pipe(
          Effect.runPromise
        ),
        { _tag: 'VideoArchiveError', message: /Invalid ZIP archive/ }
      );
    });
  }
});

test('requires complete central-directory entries even when the end record is present', async () => {
  const archive = zipBytes([{ name: 'index.html', content: CONTENT }]);
  const end = archive.length - 22;
  const central = archive.readUInt32LE(end + 16);
  const incomplete = Buffer.concat([archive.subarray(0, end - 1), archive.subarray(end)]);
  const entryLength = Buffer.from(archive);
  entryLength.writeUInt16LE(0xff_ff, central + 28);
  const entryCount = Buffer.from(archive);
  entryCount.writeUInt16LE(2, end + 10);
  for (const bytes of [incomplete, entryLength, entryCount]) {
    await assert.rejects(readZipEntries(() => Effect.void)(bytes).pipe(Effect.runPromise), {
      _tag: 'VideoArchiveError',
      message: /Invalid ZIP archive/
    });
  }
});

test('accepts complete ZIP comments and ZIP64 end records without changing body bytes', async () => {
  const archive = zipBytes([{ name: 'index.html', content: CONTENT }], { descriptor: true });
  const end = archive.length - 22;
  const comment = Buffer.alloc(0xff_ff, 0x61);
  const commented = Buffer.concat([archive, comment]);
  commented.writeUInt16LE(comment.length, end + 20);

  const end64 = Buffer.alloc(56);
  end64.writeUInt32LE(0x06_06_4b_50, 0);
  end64.writeBigUInt64LE(44n, 4);
  end64.writeUInt16LE(45, 12);
  end64.writeUInt16LE(45, 14);
  end64.writeBigUInt64LE(1n, 24);
  end64.writeBigUInt64LE(1n, 32);
  end64.writeBigUInt64LE(BigInt(archive.readUInt32LE(end + 12)), 40);
  end64.writeBigUInt64LE(BigInt(archive.readUInt32LE(end + 16)), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07_06_4b_50, 0);
  locator.writeBigUInt64LE(BigInt(end), 8);
  locator.writeUInt32LE(1, 16);
  const endRecord = Buffer.from(archive.subarray(end));
  endRecord.fill(0xff, 8, 20);
  const zip64 = Buffer.concat([archive.subarray(0, end), end64, locator, endRecord]);

  for (const bytes of [commented, zip64]) {
    const contents: Uint8Array[] = [];
    await readZipEntries((_path, body) =>
      body.pipe(
        Stream.mkUint8Array,
        Effect.tap(content =>
          Effect.sync(() => {
            contents.push(content);
          })
        )
      )
    )(bytes).pipe(Effect.runPromise);
    assert.deepEqual(
      contents.map(content => Buffer.from(content)),
      [CONTENT]
    );
    await assert.rejects(readZipEntries(() => Effect.void)(bytes.subarray(0, -1)).pipe(Effect.runPromise), {
      _tag: 'VideoArchiveError',
      message: /Invalid ZIP archive/
    });
  }
});

test('bounds entry size, total expanded bytes and entry count, even for ignored streamed bodies', async () => {
  const limits = { maxEntryBytes: 64 * 1024, maxTotalBytes: 96 * 1024, maxEntries: 2 };
  const read = (bytes: Buffer) => readZipEntries(() => Effect.void, limits)(bytes).pipe(Effect.runPromise);
  const file = { name: 'ignored.bin', content: Buffer.alloc(64 * 1024) };
  for (const descriptor of [false, true]) {
    await read(zipBytes([file], { descriptor }));
    await assert.rejects(read(zipBytes([{ ...file, content: Buffer.alloc(64 * 1024 + 1) }], { descriptor })), {
      _tag: 'VideoArchiveError',
      message: /ZIP member exceeds 65536 bytes/
    });
    await read(zipBytes([file, { ...file, content: Buffer.alloc(32 * 1024) }], { descriptor }));
    await assert.rejects(read(zipBytes([file, { ...file, content: Buffer.alloc(32 * 1024 + 1) }], { descriptor })), {
      _tag: 'VideoArchiveError',
      message: /ZIP expanded size exceeds 98304 bytes/
    });
  }
  await read(
    zipBytes([
      { ...file, content: '' },
      { ...file, content: '' }
    ])
  );
  await assert.rejects(read(zipBytes(Array.from({ length: 3 }, () => ({ ...file, content: '' })))), {
    _tag: 'VideoArchiveError',
    message: /ZIP entry count exceeds 2/
  });
  const oversized = zipBytes([{ ...file, content: '' }]);
  oversized.writeUInt32LE(256 * 1024 ** 2 + 1, 22);
  await assert.rejects(
    readZipEntries(() => Effect.void)(oversized).pipe(Effect.runPromise),
    /ZIP member exceeds 268435456 bytes/
  );
});

test('consumes bodies inside the archive scope and releases it on failure', async () => {
  const archive = zipBytes(
    [
      { name: 'one', content: CONTENT },
      { name: 'two', content: CONTENT }
    ],
    { descriptor: true }
  );
  const contents: Uint8Array[] = [];
  await readZipEntries((_path, body) =>
    body.pipe(
      Stream.mkUint8Array,
      Effect.map(bytes => {
        contents.push(bytes);
      })
    )
  )(archive).pipe(Effect.runPromise);
  assert.deepEqual(
    contents.map(bytes => Buffer.from(bytes)),
    [CONTENT, CONTENT]
  );
  let retained: Parameters<Parameters<typeof readZipEntries>[0]>[1] | undefined;
  await assert.rejects(
    readZipEntries((_path, body) => {
      retained = body;
      return Effect.fail(new VideoArchiveError({ message: 'consumer failed' }));
    })(archive).pipe(Effect.runPromise),
    /consumer failed/
  );
  assert.ok(retained);
  await assert.rejects(retained.pipe(Stream.runDrain, Effect.runPromise), /archive stream ended/);
});
