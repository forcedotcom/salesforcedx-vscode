# Salesforce Apex Library

[![License](https://img.shields.io/badge/License-BSD%203--Clause-blue.svg)](https://opensource.org/licenses/BSD-3-Clause)

## Introduction

Typescript library to support the [Salesforce Extensions for VS Code](https://github.com/forcedotcom/salesforcedx-vscode/) and the [Apex Plugin for the Salesforce CLI](https://github.com/salesforcecli/plugin-apex).

Starting with 10.0.0, `@salesforce/apex-node` is maintained in the Salesforce VS Code monorepo. Report library issues in [salesforcedx-vscode](https://github.com/forcedotcom/salesforcedx-vscode/issues).

<br/>

## API entry points

- `@salesforce/apex-node` is the Promise and class API.
- `@salesforce/apex-node/effect` is the primary API for new Effect operations, schemas, and errors.
- `@salesforce/apex-node/effect/node` provides `NodeFileOutputLayer` for Effect consumers on Node.

## Migrating from the published 9.x API to the monorepo major

The root remains the Promise/class entry point for CLI and Node tools. Keep importing `ExecuteService`, `TestService`, `LogService`, `CancellationTokenSource`, and `CoverageReporter` from `@salesforce/apex-node`. Do not convert a working class call to Effect just to change the package version. The new package has an explicit exports map: import from the root or the documented Effect entry points, not from `lib/src`, `out/src`, or another internal path.

### Imports and values

- Move `ApexTestRunResultStatus` and `TestRunIdResult` imports from `@salesforce/apex-node/lib/src/tests/types.js` to the root. They are types, not runtime objects.
- Use `ApexTestOutcome` instead of `ApexTestResultOutcome` for individual tests, and use string values such as `'Pass'` and `'Fail'`. A run summary uses `ApexTestRunResultStatus` instead (for example, `'Passed'` or `'Failed'`). Check each old enum member's **value**, not its key, when replacing it. `TestLevel` and `ResultFormat` are also types: use values such as `'RunLocalTests'` and `'junit'` instead of `TestLevel.RunLocalTests` and `ResultFormat.junit`.
- Use `ApexTestProgressReporter` for a test progress callback object. The asynchronous test facade still calls `progress.report(value)`; you do not need to change the argument order.
- Align the consumer's `@salesforce/core` version with the library's before passing a `Connection` to a service. Handle optional or nullable result fields explicitly; for example, a log record may not have `LogUser` or a non-null `LogUser.Name`.

### Class calls, reporters, and files

| Published API | Monorepo API |
| --- | --- |
| `ExecuteService.executeAnonymous({ apexCode, ... })` | Read files or stdin in the caller and pass `{ apexCode }`. Both APIs accept `debugLevel` and `debugCategories`; a nonempty category list wins. Omitting both sends `DEBUGONLY`. |
| `HumanReporter`, `TapReporter`, `JUnitReporter` and the TAP/JUnit transformers | Use the root formatters `formatHuman({ testResult, detailedCoverage, concise?, showCategory?, color? })`, `formatTap(result, epilog?)`, and `formatJUnit(result, detailedCoverage?)`. Consume the returned text directly and keep terminal printing and CLI exit codes in the caller. |
| `MarkdownTextFormatTransformer` | Use `formatMarkdownTextReport(result, options)` from `/effect`, then run the Effect at the caller's boundary. Its options include `format`, `sortOrder`, and `codeCoverage`. |
| `TestService.buildSuite` and `TestService.getTestsInSuite` | Use `/effect` `buildSuite(connection, suiteName, testClasses)` and `getTestsInSuite(connection, suiteId)`. The membership type is `TestSuiteMembership`. To look up a suite by name, call `retrieveSuiteId` and handle the missing ID before fetching members. |
| Standalone `writeResultFiles` / `writeAsyncResultsToFile` root functions | Use `TestService.writeResultFiles(result, outputDirConfig, codeCoverage?, reportOptions?)`. Put report formats in `resultFormats` and extra files in `fileInfos` on `outputDirConfig`. Report options go in the fourth argument, not the coverage position. |

`TestService.buildSyncPayload` and `TestService.buildAsyncPayload` still accept positional arguments on the class. Narrow the synchronous payload's level to `'RunSpecifiedTests'` before calling; do not cast a general `TestLevel` to it. If deliberately moving payload calls to `/effect`, pass the selected connection and a named options object. For example, `service.buildAsyncPayload(level, tests, classes, suites, category, skipCoverage)` becomes `buildAsyncPayload(connection, { testLevel: level, tests, classNames: classes, suiteNames: suites, category, skipCodeCoverage: skipCoverage })` and returns an Effect, not a Promise.

Install the actual candidate tarball in the consumer checkout and run the consumer's compile/typecheck before changing its release dependency. Check existing behavior as well as compilation, especially where argument types did not change but flags, defaults, or output may have changed. Step-by-step instructions are in the [migration guide](docs/migration-guide.md). See the [consumer compatibility record](https://github.com/forcedotcom/salesforcedx-vscode/blob/develop/packages/salesforcedx-apex/docs/consumer-compatibility.md) for the release gate.

## Using the Effect API

The existing Promise/class entry point remains available for its current consumers. New Apex behavior is developed in `@salesforce/apex-node/effect`. `ExecuteService` adapts the shared Effect implementation to the CLI response and Promise error contracts; other classes have not migrated yet.

### Effect API with an explicit connection

`executeAnonymous(connection, options)` is exported from `@salesforce/apex-node/effect`. It returns an Effect with typed operation and response errors. The consumer selects the connection and supplies Apex source text; file reading and terminal input belong to the consumer.

An extension can obtain the current connection from services for each operation:

```ts
import { executeAnonymous } from '@salesforce/apex-node/effect';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';

const executeWithServices = Effect.gen(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const connection = yield* api.v2.services.ConnectionService.use(service => service.getConnection());
  return yield* executeAnonymous(connection, { apexCode: 'System.debug(1);' });
});
```

The services extension also keeps its `ExecuteAnonymousService` API for callers that need its result shape and editor reporting. Its execution method delegates to `executeAnonymous`:

```ts
const api = yield * (yield * ExtensionProviderService).getServicesApi;
const { result, logBody, logId } = yield* api.v2.services.ExecuteAnonymousService.use(service =>
  service.executeAndRetrieveLog(code)
);
```

A consumer outside VS Code passes its own connection without depending on services:

```ts
import { executeAnonymous } from '@salesforce/apex-node/effect';
import * as Effect from 'effect/Effect';

const result = await Effect.runPromise(executeAnonymous(connection, { apexCode: 'System.debug(1);' }));
```

### Consumer-owned Effect injection

A consumer may still use Effect layers to select a connection. Its own tag and layer supply the connection; `apex-node` does not require a package connection tag. For example, a consumer outside VS Code can compose a connection layer with the Apex operation:

```ts
import { executeAnonymous } from '@salesforce/apex-node/effect';
import type { Connection } from '@salesforce/core';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';

const AppConnection = Context.GenericTag<Connection>('my-app/Connection');
const connectionLayer = Layer.succeed(AppConnection, connection);
const operation = AppConnection.pipe(
  Effect.flatMap(selected => executeAnonymous(selected, { apexCode: 'System.debug(1);' }))
);
const result = await Effect.runPromise(operation.pipe(Effect.provide(connectionLayer)));
```

A fixed layer captures its connection when constructed. An extension that needs the current default org should resolve the connection for each operation, as in the services example.

### Execute anonymous input

Both `executeAnonymous` APIs accept `{ apexCode: string }`. The caller reads files or stdin and passes the resulting source text. `ExecuteService` no longer accepts `apexFilePath`, `userInput`, or `Buffer` source values. An empty source string is still submitted to Salesforce for validation.

```ts
import { readFile } from 'node:fs/promises';
import { ExecuteService } from '@salesforce/apex-node';

const apexCode = await readFile(file, 'utf8');
const result = await new ExecuteService(connection).executeAnonymous({ apexCode });
```

CLI hosts must implement `--file`, piped stdin, and interactive input themselves, then pass the source as `apexCode`.

The Effect API returns a success-only outcome. Compilation and runtime failures use `ApexCompileError` and `ApexRuntimeError`, carrying host-neutral line/column, diagnostic text, and any debug log; malformed SOAP produces `ApexResponseDecodeError`. `ExecuteService` adapts compile/runtime errors back to the CLI's `compiled`, `success`, `logs`, and `diagnostic` response, while other errors remain rejected Promises with plain messages. The VS Code services adapter handles the typed execution failures as diagnostic data for its editor and output-channel contract.

### Logs

`listLogs(connection, options?)` retrieves every matching Tooling API log page in descending start-time order by default. Options filter by `userId` or `userIds`, operation substring, inclusive `startTimeAfter` and `startTimeBefore`, and cursor. Both it and `getLogRecords(connection, numberOfLogs?)` return `ApexLogRecord` with the original timestamp. `getLogRecords` preserves the CLI's positive-count validation and 25-record cap. For display, call `logService.getLogRecords(numberOfLogs, { localStartTime: true })` to format `StartTime` as ISO 8601 with the machine's local time-zone offset. Optional nullable Tooling API fields decode to optional fields. `getLogBody(connection, logId)` retrieves a body using a validated `ApexLogId`.

Both `LogService.getLogs(options)` and the Effect `getLogs(connection, options, writeLog?)` accept `dateRange: { startTimeAfter, startTimeBefore }` instead of `logId` or `numberOfLogs`. Both timestamps are inclusive ISO 8601 bounds; all matching logs are retrieved without the 25-record cap. Use `outputDir` with the class to write buffered bodies, or pass the Effect API a `writeLog(fileName, body)` operation.

To pipe log bodies without buffering them, use `logService.getLogs({ dateRange, stream: true })` (also works with ID or count selection). Each result has a `logId` and a Node `logStream`. Reading the stream starts the body request; stream errors include download failures. The caller owns the destination when using streams.

`streamLogs(connection, options)` collects immediately and then on the supplied Effect schedule. `pollOptions(index)` returns `Option.none()` to skip a poll or `Option.some(filters)` to query; `filterLogs` selects records before body retrieval. The stream emits `Log`, `QueryError`, and `BodyError` events, continuing after request failures. Consumers own window gating, trace flags, org changes, deduplication, storage, and interruption.

### Synchronous tests and normalized results

```ts
import { runTestSynchronous } from '@salesforce/apex-node/effect';
import * as Effect from 'effect/Effect';

const result = await Effect.runPromise(
  runTestSynchronous(connection, { tests: [{ className: 'MyTest' }], testLevel: 'RunSpecifiedTests' })
);
```

Failed tests remain in `result.tests` with a failed summary, not on the Effect error channel. Request failures use `ApexOperationError`; malformed responses use `ApexResponseDecodeError`. Interruption uses normal Effect cancellation. `formatSyncResults(connection, response, startTime)` normalizes an existing Tooling response. Diagnostics contain only message, stack trace, class name, and optional line/column values; hosts decide how to display them.

`TestResultSchema`, `TestResultRawSchema`, and the component schemas describe the existing JSON result contract. `transformTestResult` separates setup methods from regular tests and combines setup/execution time without host APIs. The async class also uses this shared normalization.

`TestService.runTestSynchronous(options, codeCoverage, token)` retains its Promise result, cancellation-token check, permission messages, and coverage enrichment. Coverage retrieval remains in the existing class implementation; the new Effect operation returns execution results without querying coverage. Reporting and file output remain separate class operations.

### Code coverage retrieval

`@salesforce/apex-node/effect` exports three coverage operations, each taking the caller-selected connection:

- `getOrgWideCoverage(connection)` returns a percentage string, or `'0%'` if no record exists.
- `getPerClassCodeCoverage(connection, apexTestClassIds)` takes a `ReadonlySet<string>` and returns a `Map<string, PerClassCoverage[]>` keyed by `${testClassId}-${methodName}`. An empty set returns an empty map without querying.
- `getAggregateCodeCoverage(connection, apexClassIds)` takes a `ReadonlySet<string>` and returns `{ codeCoverageResults, totalLines, coveredLines }`. An empty set queries all aggregate records, preserving the org's **Store Only Aggregate Code Coverage** behavior.

Both ID-filtered operations batch at 500 IDs and retrieve every Tooling query page. Request failures use `ApexOperationError`; malformed responses use `ApexResponseDecodeError`. Interruption stops further retrieval, but cannot cancel a request already submitted through the connection.

Coverage schemas are exported from `./effect` and use the shared `QueryEnvelope`; unfinished pages require `nextRecordsUrl`, and page records are readonly. Org-wide coverage normalizes numeric or numeric-string percentages. Existing `TestService` consumers continue to use the Promise adapter; test execution, reporting, and coverage decorations are unchanged.

### Asynchronous test execution

`runTestAsynchronous(connection, options, polling?)` is an Effect that submits the Tooling API request and returns `{ id, stream, cancel }`. Consume the stream within the same scoped Effect. It polls `ApexTestRunResult` lazily, emitting `Progress` events and a terminal `Result` with the test run ID and final summary. Request and malformed-response failures use `ApexOperationError` and `ApexResponseDecodeError`.

```ts
import { runTestAsynchronous } from '@salesforce/apex-node/effect';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';

const run = runTestAsynchronous(connection, { testLevel: 'RunLocalTests' }).pipe(
  Effect.flatMap(({ id, stream }) =>
    Stream.runForEach(stream, event => Effect.log('Apex test run', { testRunId: id, event }))
  ),
  Effect.scoped
);
await Effect.runPromise(run);
```

Closing the scope before the stream completes aborts unfinished queue items, including paginated queue items. Call `cancel()` to request an explicit abort. Cleanup failures surface as defects rather than being silently ignored. Keep the scope around the stream consumer, not the entire application.

Polling defaults to two seconds; `polling.interval` accepts an Effect `DurationInput`. There is no CometD fallback. Consumers own deadlines and UI formatting. This API reports execution progress; result formatting, coverage, and file output remain separate operations.

The Promise test API uses the same status query and terminal-status rules, retaining its one-second interval, four-hour default timeout, and cancellation-token contract. A submission wait timeout returns the run ID without aborting the remote run. Log tailing still uses core's streaming client; the [streaming ownership decision](docs/adr/0006-effect-polling-and-streaming-ownership.md) records the inventory and Effect/CLI boundary.

### Effect report formatting

`formatHumanReport`, `formatTapReport`, `formatJUnitReport`, and `formatMarkdownTextReport` return report strings through Effects with `ApexReportError`. They preserve the existing report content and options. `MarkdownTextReporterOptions`, `OutputFormat`, and `TestSortOrder` are exported from both the root and `/effect`. Markdown/text defaults remain Markdown, runtime sorting, 5000 ms performance threshold, 75% coverage threshold, and coverage disabled. The default timestamp uses the Effect clock. Human formatting preserves LF within tables and host-native separators between sections; an explicit `lineEnding` normalizes the complete Effect report to LF or CRLF. TAP formatting and coverage source parsing default to LF; callers can select CRLF.

```ts
import { formatMarkdownTextReport } from '@salesforce/apex-node/effect';
import * as Effect from 'effect/Effect';

const report = await Effect.runPromise(
  formatMarkdownTextReport(testResult, { format: 'text', codeCoverage: true })
);
```

`buildCoverageMap(coverage, sources)` accepts sources keyed by Apex class/trigger name, each with a resolved `path` and required `content`. It does not discover or read files. Coverage maps retain records for classes without supplied source. `generateCoverageReports(coverage, sources, options)` defaults to `text-summary`, the existing filenames and watermarks, and nested summarization. HTML and HTML-SPA reports require source text for every covered file; missing text fails with `ApexReportError` before report generation. Supply `IstanbulReports` with the host's Istanbul factories; the host owns its writer, assets, and destination:

```ts
import { generateCoverageReports, IstanbulReports } from '@salesforce/apex-node/effect';
import * as Effect from 'effect/Effect';
import * as libReport from 'istanbul-lib-report';
import * as reports from 'istanbul-reports';

await Effect.runPromise(
  generateCoverageReports(coverage, sources).pipe(
    Effect.provideService(IstanbulReports, {
      createContext: options => libReport.createContext({ ...options, dir: reportDir }),
      createReport: reports.create
    })
  )
);
```

The Effect entry point has no Node file/stream dependencies. Existing class and Node stream reporters remain available.

### Result-file output

`writeResultFiles(result, outputDirConfig, options?)` uses the caller's `FileOutput` for report files only. `TestService` defaults to the Node implementation for both reports and asynchronous debug writes of `rawResults.json`. To supply a host writer for both, use `createTestServiceWithFileOutput` from `@salesforce/apex-node/effect/testServiceWithFileOutput`. As specified by [ADR 0003](docs/adr/0003-node-filesystem-with-web-polyfill.md), the default uses Node filesystem APIs; consuming web bundles substitute the `@salesforce/core/fs` memfs facade.

Each result file streams through Effect Platform `FileSystem.sink` into a scoped temporary file on the destination's filesystem. Only a completed stream is renamed into place; a started rename finishes before interruption is reported. Failures or interruption before commit preserve the previous destination and clean up staged output. Cleanup failures remain in the error's cause text or interruption cause. The platform scopes the temporary file and file handle. `FileOutputLayer` requires caller-provided `FileSystem` and `Path` services; `NodeFileOutputLayer` supplies the Node defaults and can be replaced with platform layers by Effect consumers. The existing Promise/class API continues to default to Node filesystem behavior. Filenames and output order are unchanged. Plain-text reports preserve literal test names and coverage labels.

Filesystem and serialization failures use `FileOutputError` with operation, destination path, message, and optional cause text. Failures after earlier files succeeded use `PartialResultFilesError`, carrying the nonempty `writtenFiles` list and the typed `FileOutputError` or `ApexReportError` cause. Earlier files remain committed; no later files start. Run-ID sidecar failures are no longer logged and ignored. Custom `FileOutput` implementations own their filesystem's commit and cleanup behavior. Node Effect consumers can import `NodeFileOutputLayer` from `@salesforce/apex-node/effect/node`; `@salesforce/apex-node/effect` remains host-neutral.

## Getting Started

If you're interested in contributing, take a look at the [CONTRIBUTING](./CONTRIBUTING.md) guide.

If you're interested in building the plugin and library locally, take a look at the [Developing](./contributing/developing.md) doc.
