/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { MarkdownTextReporterOptions } from '../reporters/markdownTextReporter.js';
import type { ApexReportError } from './errors.js';
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import { isNotUndefined } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { nls } from '../i18n/index.js';
import { formatJUnitChunks } from '../reporters/formatJUnit.js';
import { formatTapChunks } from '../reporters/formatTap.js';
import { stringifyTestResultChunks } from '../streaming/testResultStringify.js';
import { type OutputDirConfig, type TestResult, type TestRunIdResult } from '../tests/apiTypes.js';
import { FileOutput, FileOutputError, PartialResultFilesError } from './fileOutput.js';
import { formatMarkdownTextReportStream, type HumanReporterOptions } from './reporters.js';
import { ResultFileFormatsSchema, ResultFormatsSchema, type ResultFileFormat } from './testTypes.js';

export type WriteResultFilesOptions = MarkdownTextReporterOptions &
  Pick<HumanReporterOptions, 'detailedCoverage'> & {
    /** Write the run ID sidecar when a run ID exists. Defaults to true. */
    writeTestRunId?: boolean;
    /** Include setup results in compact result JSON. Defaults to false for apex-node parity. */
    includeSetup?: boolean;
    codeCoverage?: boolean;
  };

const stringifyJsonArrayChunks = (values: readonly unknown[]) =>
  Stream.fromIterable(values, { chunkSize: 1 }).pipe(
    Stream.map(value => JSON.stringify(value) ?? 'null'),
    Stream.intersperse(','),
    Stream.prepend(['[']),
    Stream.concat(Stream.make(']'))
  );

const fileNameForResultFormat = (format: ResultFileFormat, fileId: string): string => {
  switch (format) {
    case 'json':
      return `test-result-${fileId}.json`;
    case 'tap':
      return `test-result-${fileId}-tap.txt`;
    case 'junit':
      return `test-result-${fileId}-junit.xml`;
    case 'markdown':
      return `test-result-${fileId}.md`;
    case 'text':
      return `test-result-${fileId}.txt`;
  }
};

const writeFiles = Effect.fn('Apex.writeResultFiles.writeFiles')(function* (
  result: TestResult | TestRunIdResult,
  outputDirConfig: OutputDirConfig,
  options: WriteResultFilesOptions = {}
) {
  const fileOutput = yield* FileOutput;
  const { dirPath, fileInfos } = outputDirConfig;
  const resultFormats = yield* Schema.decodeUnknownEffect(ResultFormatsSchema)(outputDirConfig.resultFormats).pipe(
    Effect.catchTag('SchemaError', () => Effect.die(new Error(nls.localize('resultFormatErr'))))
  );
  const testResult = 'summary' in result ? result : undefined;
  const fileFormats =
    resultFormats && testResult
      ? yield* Schema.decodeUnknownEffect(ResultFileFormatsSchema)(resultFormats).pipe(
          Effect.catchTag('SchemaError', () => Effect.die(new Error(nls.localize('resultFileFormatErr'))))
        )
      : [];
  yield* fileOutput.createDirectory(dirPath);

  const testRunId = 'summary' in result ? result.summary.testRunId : result.testRunId;
  const fileId = testRunId?.length ? testRunId : 'default';
  const testRunIdFiles =
    options.writeTestRunId !== false && isNotUndefined(testRunId)
      ? yield* fileOutput.writeFile(dirPath, 'test-run-id.txt', Stream.make(testRunId)).pipe(Effect.map(path => [path]))
      : [];

  const resultFiles = yield* Effect.forEach(
    testResult ? fileFormats.map(format => ({ format, testResult })) : [],
    Effect.fn('Apex.writeResultFiles.writeReport')(function* ({ format, testResult: reportResult }) {
      const fileName = fileNameForResultFormat(format, fileId);
      return yield* Match.value(format).pipe(
        Match.when('json', () =>
          fileOutput.writeFile(
            dirPath,
            fileName,
            Stream.fromIterable(stringifyTestResultChunks(reportResult, { includeSetup: options.includeSetup }))
          )
        ),
        Match.when('tap', () => fileOutput.writeFile(dirPath, fileName, formatTapChunks(reportResult))),
        Match.when('junit', () =>
          fileOutput.writeFile(dirPath, fileName, formatJUnitChunks(reportResult, options.detailedCoverage))
        ),
        Match.whenOr('markdown', 'text', reportFormat =>
          formatMarkdownTextReportStream(reportResult, {
            ...options,
            format: reportFormat,
            codeCoverage: options.codeCoverage
          }).pipe(Effect.flatMap(chunks => fileOutput.writeFile(dirPath, fileName, chunks)))
        ),
        Match.exhaustive
      );
    }),
    { concurrency: 1 }
  );

  const coverageFiles =
    options.codeCoverage && testResult
      ? yield* fileOutput
          .writeFile(
            dirPath,
            `test-result-${fileId}-codecoverage.json`,
            stringifyJsonArrayChunks(
              testResult.tests
                .map(test => test.perClassCoverage)
                .filter(coverage => isNotUndefined(coverage) && coverage.length > 0)
            )
          )
          .pipe(Effect.map(path => [path]))
      : [];

  const flowCoverage =
    options.codeCoverage && testResult
      ? testResult.tests.flatMap(({ id, methodName, fullName, flowCoverage: coverage }) =>
          coverage ? [{ id, methodName, fullName, ...coverage }] : []
        )
      : [];
  const flowCoverageFiles =
    flowCoverage.length > 0
      ? [
          yield* fileOutput.writeFile(
            dirPath,
            `test-result-${fileId}-flowcoverage.json`,
            stringifyJsonArrayChunks(flowCoverage)
          )
        ]
      : [];

  const infoFiles = fileInfos
    ? yield* Effect.forEach(
        fileInfos,
        Effect.fn('Apex.writeResultFiles.writeFileInfo')(function* ({ filename, content }) {
          const fileContent =
            typeof content === 'string'
              ? content
              : yield* Effect.try({
                  try: () => JSON.stringify(content) ?? 'null',
                  catch: cause =>
                    new FileOutputError({
                      operation: 'serialize',
                      path: `${dirPath}/${filename}`,
                      message: `Could not serialize ${filename}: ${String(cause)}`
                    })
                });
          return yield* fileOutput.writeFile(dirPath, filename, Stream.make(fileContent));
        }),
        { concurrency: 1 }
      )
    : [];

  return [...testRunIdFiles, ...resultFiles, ...coverageFiles, ...flowCoverageFiles, ...infoFiles];
});

/** Writes results in order, preserving complete output and reporting committed paths on failure. */
export const writeResultFiles = Effect.fn('Apex.writeResultFiles')(function* (
  result: TestResult | TestRunIdResult,
  outputDirConfig: OutputDirConfig,
  options: WriteResultFilesOptions = {}
) {
  const fileOutput = yield* FileOutput;
  const writtenFiles = yield* Ref.make<readonly string[]>([]);
  const onFailure = (cause: FileOutputError | ApexReportError) =>
    Ref.get(writtenFiles).pipe(
      Effect.flatMap(paths =>
        Effect.fail(
          Arr.isReadonlyArrayNonEmpty(paths)
            ? new PartialResultFilesError({ writtenFiles: paths, message: cause.message, cause })
            : cause
        )
      )
    );
  return yield* writeFiles(result, outputDirConfig, options).pipe(
    Effect.provideService(FileOutput, {
      ...fileOutput,
      writeFile: (...args) =>
        fileOutput.writeFile(...args).pipe(Effect.tap(path => Ref.update(writtenFiles, paths => [...paths, path])))
    }),
    Effect.catchTags({ FileOutputError: onFailure, ApexReportError: onFailure })
  );
});
