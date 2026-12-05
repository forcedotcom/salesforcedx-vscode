/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import { Effect, Schema, Stream } from 'effect';
import * as Zip from 'effect/encoding/Zip';
import * as FileSystem from 'effect/FileSystem';
import * as Path from 'effect/Path';
import { createHash } from 'node:crypto';

export class VideoArchiveError extends Schema.TaggedError<VideoArchiveError>()('VideoArchiveError', {
  message: Schema.String
}) {}

const ReportSummary = Schema.Struct({
  metadata: Schema.Struct({ ci: Schema.Struct({ commitHash: Schema.String }) }),
  files: Schema.Array(Schema.Struct({ fileName: Schema.String, fileId: Schema.String }))
});
const TestResult = Schema.Struct({
  status: Schema.String,
  retry: Schema.Number,
  startTime: Schema.String,
  attachments: Schema.optional(
    Schema.Array(
      Schema.Struct({ name: Schema.String, contentType: Schema.String, path: Schema.optional(Schema.String) })
    )
  )
});
const PlaywrightTest = Schema.Struct({
  testId: Schema.String,
  title: Schema.String,
  projectName: Schema.String,
  outcome: Schema.String,
  results: Schema.Array(TestResult)
});
const PlaywrightFile = Schema.Struct({ tests: Schema.Array(PlaywrightTest) });

type PlaywrightTest = Schema.Schema.Type<typeof PlaywrightTest>;
type TestResult = Schema.Schema.Type<typeof TestResult>;
type ArchivePair = { readonly report: string; readonly results: string };

const ZipMemberPath = Schema.String.check(
  Schema.makeFilter(
    path =>
      (!path.startsWith('/') && !/^[A-Za-z]:/.test(path) && !path.includes('\\') && !path.split('/').includes('..')) ||
      `Unsafe ZIP member path: ${JSON.stringify(path)}`
  )
);

// Zip.decode stops at the first central-directory signature; check the unread archive tail separately.
const CompleteZipArchive = Schema.Uint8Array.check(
  Schema.makeFilter(bytes => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // The end record is 22 bytes plus an optional 16-bit-length comment.
    for (let end = bytes.length - 22; end >= Math.max(0, bytes.length - 22 - 0xff_ff); end--) {
      if (view.getUint32(end, true) !== 0x06_05_4b_50 || end + 22 + view.getUint16(end + 20, true) !== bytes.length) {
        continue;
      }
      let count = view.getUint16(end + 10, true);
      let size = view.getUint32(end + 12, true);
      let offset = view.getUint32(end + 16, true);
      let directoryEnd = end;
      const locator = end - 20;
      if (locator >= 0 && view.getUint32(locator, true) === 0x07_06_4b_50) {
        const end64 = Number(view.getBigUint64(locator + 8, true));
        if (end64 > locator - 56 || view.getUint32(end64, true) !== 0x06_06_4b_50) {
          return 'Missing or truncated ZIP64 end-of-central-directory record';
        }
        if (BigInt(end64) + 12n + view.getBigUint64(end64 + 4, true) !== BigInt(locator)) {
          return 'Invalid ZIP64 end-of-central-directory record length';
        }
        count = Number(view.getBigUint64(end64 + 32, true));
        size = Number(view.getBigUint64(end64 + 40, true));
        offset = Number(view.getBigUint64(end64 + 48, true));
        directoryEnd = end64;
      } else if (count === 0xff_ff || size === 0xff_ff_ff_ff || offset === 0xff_ff_ff_ff) {
        return 'Missing ZIP64 end-of-central-directory locator';
      }
      if (offset > directoryEnd || size !== directoryEnd - offset) {
        return 'Missing or truncated ZIP central directory';
      }
      let at = offset;
      for (let entry = 0; entry < count; entry++) {
        if (at + 46 > directoryEnd || view.getUint32(at, true) !== 0x02_01_4b_50) {
          return 'Missing or truncated ZIP central-directory entry';
        }
        at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      }
      return at === directoryEnd || 'Invalid ZIP central-directory size or entry count';
    }
    return 'Missing or truncated ZIP end-of-central-directory record';
  })
);

// Bound decompression work, including bodies we don't retain and entries with data descriptors (no header size).
const archiveLimits = { maxEntryBytes: 256 * 1024 ** 2, maxTotalBytes: 1024 ** 3, maxEntries: 10_000 };
const invalidArchive = (cause: { readonly message: string }) =>
  new VideoArchiveError({ message: `Invalid ZIP archive: ${cause.message}` });

export const readZipEntries = (
  use: (path: string, body: Stream.Stream<Uint8Array, VideoArchiveError>) => Effect.Effect<unknown, VideoArchiveError>,
  limits: typeof archiveLimits = archiveLimits
) =>
  Effect.fn('playwrightVideos.readZipEntries')(function* (bytes: Uint8Array) {
    yield* Schema.decodeUnknownEffect(CompleteZipArchive)(bytes).pipe(Effect.mapError(invalidArchive));
    let totalBytes = 0;
    let entryCount = 0;
    return yield* Stream.succeed(bytes).pipe(
      Stream.pipeThroughChannel(Zip.decode()),
      Stream.runForEach(
        Effect.fn('playwrightVideos.readZipEntry')(function* (entry) {
          const path = yield* Schema.decodeUnknownEffect(ZipMemberPath)(entry.header.path).pipe(
            Effect.mapError(invalidArchive)
          );
          if (++entryCount > limits.maxEntries) {
            return yield* new VideoArchiveError({ message: `ZIP entry count exceeds ${limits.maxEntries}` });
          }
          const checkSize = Effect.fnUntraced(function* (size: number, additionalBytes = size) {
            if (size > limits.maxEntryBytes) {
              return yield* new VideoArchiveError({
                message: `ZIP member exceeds ${limits.maxEntryBytes} bytes: ${path}`
              });
            }
            if (totalBytes + additionalBytes > limits.maxTotalBytes) {
              return yield* new VideoArchiveError({
                message: `ZIP expanded size exceeds ${limits.maxTotalBytes} bytes`
              });
            }
          });
          yield* checkSize(entry.header.size ?? 0);
          let entryBytes = 0;
          const body = entry.body.pipe(
            Stream.mapError(invalidArchive),
            Stream.tap(chunk =>
              checkSize(entryBytes + chunk.length, chunk.length).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    entryBytes += chunk.length;
                    totalBytes += chunk.length;
                  })
                )
              )
            )
          );
          // Never pull ahead or retain entry streams: advancing invalidates the previous body.
          yield* use(path, body);
          yield* Stream.runDrain(body);
        })
      ),
      Effect.catchTag('ZipError', cause => Effect.fail(invalidArchive(cause)))
    );
  });

const readMember = (name: string) =>
  Effect.fn('playwrightVideos.readMember')(function* (bytes: Uint8Array) {
    let content: Buffer | undefined;
    yield* readZipEntries((path, body) =>
      path === name && content === undefined
        ? body.pipe(
            Stream.mkUint8Array,
            Effect.tap(value =>
              Effect.sync(() => {
                content = Buffer.from(value);
              })
            )
          )
        : Effect.void
    )(bytes);
    return yield* Effect.succeed(content).pipe(
      Effect.filterOrFail(
        value => value !== undefined,
        () => new VideoArchiveError({ message: `Missing ZIP member: ${name}` })
      )
    );
  });

const decodeUtf8 = (bytes: Buffer) => Effect.sync(() => bytes.toString('utf8'));

const parseJson = <S extends Schema.Constraint>(bytes: Buffer, schema: S) =>
  decodeUtf8(bytes).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(schema))),
    Effect.mapError(cause => new VideoArchiveError({ message: getErrorMessage(cause) }))
  );

const readReportTests = Effect.fn('playwrightVideos.readReportTests')(function* (
  report: Buffer,
  spec: string,
  sha: string
) {
  const match = yield* Effect.succeed(report).pipe(
    Effect.flatMap(readMember('index.html')),
    Effect.flatMap(decodeUtf8),
    Effect.map(html => /id="playwrightReportBase64"[^>]*>\s*data:application\/zip;base64,([A-Za-z0-9+/=]+)/.exec(html))
  );
  if (match === null) {
    return yield* new VideoArchiveError({ message: 'Missing or invalid Playwright report metadata' });
  }
  const metadata = Buffer.from(match[1], 'base64');
  const summary = yield* Effect.succeed(metadata).pipe(
    Effect.flatMap(readMember('report.json')),
    Effect.flatMap(bytes => parseJson(bytes, ReportSummary))
  );
  if (summary.metadata.ci.commitHash !== sha) {
    return yield* new VideoArchiveError({ message: 'Playwright report SHA does not match PR head' });
  }
  const matchesSpec = (candidate: (typeof summary.files)[number]) =>
    spec.endsWith(`/${candidate.fileName.replaceAll('\\', '/')}`);
  const matchingFile = summary.files.find(matchesSpec);
  if (
    matchingFile === undefined ||
    summary.files.some(candidate => candidate !== matchingFile && matchesSpec(candidate))
  ) {
    return [];
  }
  return yield* Effect.succeed(metadata).pipe(
    Effect.flatMap(readMember(`${matchingFile.fileId}.json`)),
    Effect.flatMap(bytes => parseJson(bytes, PlaywrightFile)),
    Effect.map(data => data.tests)
  );
});

const successfulTests = (tests: readonly PlaywrightTest[]) =>
  tests.flatMap(test => {
    const final = test.results.at(-1);
    return final?.status === 'passed' && (test.outcome === 'expected' || test.outcome === 'flaky')
      ? [{ test, final }]
      : [];
  });

const readMatchingVideos = Effect.fn('playwrightVideos.readMatchingVideos')(function* (
  bytes: Uint8Array,
  wanted: ReadonlySet<string>
) {
  const videos = new Map<string, Buffer>();
  yield* readZipEntries((path, body) =>
    path.endsWith('.webm')
      ? body.pipe(
          Stream.mkUint8Array,
          Effect.tap(content =>
            Effect.sync(() => {
              const digest = createHash('sha256').update(content).digest('hex');
              if (wanted.has(digest)) videos.set(digest, Buffer.from(content));
            })
          )
        )
      : Effect.void
  )(bytes);
  return videos;
});

const collectVideos = Effect.fn('playwrightVideos.collectVideos')(function* (
  pair: ArchivePair,
  tests: readonly PlaywrightTest[],
  output: string
) {
  const selectedWithPaths = successfulTests(tests).flatMap(({ test, final }) =>
    (final.attachments ?? []).flatMap(attachment =>
      attachment.contentType === 'video/webm' && attachment.path !== undefined
        ? [{ test, final, path: attachment.path }]
        : []
    )
  );
  const fileSystem = yield* FileSystem.FileSystem;
  const report = yield* fileSystem.readFile(pair.report);
  const digestsByPath = new Map<string, string>();
  const selectedPaths = new Set(selectedWithPaths.map(attachment => attachment.path));
  yield* readZipEntries((path, body) =>
    selectedPaths.has(path)
      ? body.pipe(
          Stream.runFold(
            () => createHash('sha256'),
            (hash, chunk) => hash.update(chunk)
          ),
          Effect.tap(hash =>
            Effect.sync(() => {
              digestsByPath.set(path, hash.digest('hex'));
            })
          )
        )
      : Effect.void
  )(report);
  const digests = yield* Effect.forEach(selectedWithPaths, attachment =>
    Effect.succeed(digestsByPath.get(attachment.path)).pipe(
      Effect.filterOrFail(
        digest => digest !== undefined,
        () => new VideoArchiveError({ message: 'Missing Playwright report video' })
      )
    )
  );
  const wanted = new Set(digests);
  const results = yield* fileSystem.readFile(pair.results);
  const byDigest = yield* readMatchingVideos(results, wanted);
  const pathService = yield* Path.Path;
  return yield* Effect.forEach(selectedWithPaths, (attachment, index) => {
    const digest = digests[index];
    const path = pathService.join(output, `${digest}.webm`);
    const content = byDigest.get(digest);
    if (content === undefined) {
      return Effect.fail(new VideoArchiveError({ message: `Missing test-results video: ${attachment.test.title}` }));
    }
    return fileSystem.writeFile(path, content).pipe(
      Effect.mapError(cause => new VideoArchiveError({ message: getErrorMessage(cause) })),
      Effect.as({
        path,
        title: attachment.test.title,
        project: attachment.test.projectName,
        retry: attachment.final.retry
      })
    );
  });
});

export const collectLane = Effect.fn('playwrightVideos.collectLane')(function* (
  pairs: readonly ArchivePair[],
  spec: string,
  sha: string,
  output: string
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const testsByPair = yield* Effect.forEach(pairs, pair =>
    fileSystem.readFile(pair.report).pipe(Effect.flatMap(report => readReportTests(Buffer.from(report), spec, sha)))
  );
  const latest = new Map<string, { readonly timestamp: string; readonly pair: number }>();
  for (const [pair, tests] of testsByPair.entries()) {
    for (const test of tests) {
      const final = test.results.at(-1);
      if (final === undefined) continue;
      const previous = latest.get(test.testId);
      if (previous === undefined || final.startTime > previous.timestamp) {
        latest.set(test.testId, { timestamp: final.startTime, pair });
      }
    }
  }
  const videos = yield* Effect.forEach(pairs, (pair, index) => {
    const ids = new Set([...latest].filter(([, value]) => value.pair === index).map(([testId]) => testId));
    return ids.size === 0
      ? Effect.succeed([])
      : collectVideos(
          pair,
          testsByPair[index].filter(test => ids.has(test.testId)),
          output
        );
  });
  return videos.flat();
});
