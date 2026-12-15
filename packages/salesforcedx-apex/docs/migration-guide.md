# Migrating to the `@salesforce/apex-node` monorepo major

This guide is for maintainers of a package that depends on the published
`@salesforce/apex-node` 9.x package and needs to move to the monorepo major
(the `packages/salesforcedx-apex` package in `forcedotcom/salesforcedx-vscode`).

The root entry point is still the Promise/class API. Most consumers should
**not** convert working class calls to Effect just to change the package
version — keep `ExecuteService`, `TestService`, `LogService`,
`CancellationTokenSource`, and `CoverageReporter` imports from
`@salesforce/apex-node` and fix only what the compile and behavior checks
below flag.

## Before you start

1. **Check the runtime and compiler.** The package requires Node
   `>=22.19.0`. Consumers pinned to TypeScript 4 cannot parse the candidate
   declarations — upgrade the compiler first, then recheck.
2. **Align `@salesforce/core`.** The candidate depends on
   `@salesforce/core` `^9.4.1`. If your package resolves a different major,
   a `Connection` passed to a service will not typecheck. Align versions
   before debugging anything else.
3. **Know the entry points.** The package has an explicit exports map:
   `@salesforce/apex-node` (root), `@salesforce/apex-node/effect`,
   `@salesforce/apex-node/effect/node`, and
   `@salesforce/apex-node/effect/testServiceWithFileOutput`.
   Imports from `lib/src/...`, `out/src/...`, or any other internal path
   will fail. There is no supported deep import.

## Install the candidate and prove you are testing it

Do the migration on a branch in a disposable checkout. Replace the direct
`@salesforce/apex-node` dependency with the candidate tarball given in the
release notes (and the companion `@salesforce/salesforcedx-utils` tarball,
if the release notes include one), starting from your existing lockfile.

Before trusting any compile result, verify the install actually resolved
the candidate:

- Resolve the entry point (`require.resolve('@salesforce/apex-node')`)
  and byte-compare it and its `index.d.ts` against the files in the
  tarball.
- Never count an install that silently resolved the published registry
  version as a pass.
- If compilation reports unrelated setup errors, reproduce them with the
  original dependency before attributing diagnostics to the candidate.

Only after the branch compiles and behaves (below) should the release
dependency in your `package.json` change.

## Fix the compile errors

### Deep imports and type-only imports

Types that used to live under `lib/src/...` are now root type exports:

```ts
// before
import { TestRunIdResult } from '@salesforce/apex-node/lib/src/tests/types.js';

// after
import type { TestRunIdResult } from '@salesforce/apex-node';
```

### Enums are now string unions

`ApexTestResultOutcome`, `TestLevel`, and `ResultFormat` are types, not
runtime objects. Replace member access with the old member's **value**
(check the value, not the key):

```ts
// before
import { TestLevel, ResultFormat, ApexTestResultOutcome } from '@salesforce/apex-node';
const level = TestLevel.RunLocalTests;
if (result.outcome === ApexTestResultOutcome.Pass) { /* ... */ }

// after
import type { ApexTestOutcome, ResultFormat, TestLevel } from '@salesforce/apex-node';
const level: TestLevel = 'RunLocalTests';
const format: ResultFormat = 'junit';
const pass: ApexTestOutcome = 'Pass';
if (result.outcome === pass) { /* ... */ }
```

- Individual test outcomes use `ApexTestOutcome`:
  `'Pass' | 'Fail' | 'CompileFail' | 'Skip'`.
- A run summary uses `ApexTestRunResultStatus`:
  `'Queued' | 'Processing' | 'Aborted' | 'Passed' | 'Failed' | 'Completed' | 'Skipped'`.
  If your code used `''` for "no summary yet", derive `'Passed'` or
  `'Failed'` from the failure count instead.
- Do not cast a general `TestLevel` to satisfy a narrower parameter (see
  payloads below); narrow the value at the call site.

### Reporter classes are now root formatter functions

`HumanReporter`, `TapReporter`, `JUnitReporter`, and the TAP/JUnit
transformer classes are removed. Use the root formatters, which return
text directly; printing to the terminal and setting exit codes stays in
your caller:

```ts
import { formatHuman, formatJUnit, formatTap } from '@salesforce/apex-node';

// before: new JUnitReporter().format(testResult)
// after:
const junitXml = formatJUnit(testResult);
const humanText = formatHuman(testResult, detailedCoverage, concise, showCategory);
const tapText = formatTap(testResult, epilog);
```

Signatures: `formatHuman(result, detailedCoverage, concise?, showCategory?)`
(`detailedCoverage` is a required boolean), `formatTap(result, epilog?)`,
`formatJUnit(result, detailedCoverage?)`.

For Effect consumers, `formatHumanReport`, `formatTapReport`, and
`formatJUnitReport` from `@salesforce/apex-node/effect` return the same
reports through Effects. `MarkdownTextFormatTransformer` is replaced by
`formatMarkdownTextReport(result, options)` from `/effect` (options
include `format`, `sortOrder`, and `codeCoverage`); run the Effect at your
caller's boundary.

### Nullable result fields

Optional Tooling API fields now decode as optional instead of being filled
with defaults. Handle absence explicitly — for example, a log record may
not have `LogUser`, or may have a `LogUser` without a non-null `Name`.
Declare the fields your JSON fixtures rely on as optional/nullable where
the candidate permits missing data.

### Test progress callbacks

Use the `ApexTestProgressReporter` type for a progress callback object.
The asynchronous test facade still calls `progress.report(value)` — the
argument order does not change.

## Class calls whose shape changed

### Anonymous Apex execution: `{ apexCode }` only

`ExecuteService.executeAnonymous` accepts `{ apexCode: string }` and
nothing else. The caller reads files or stdin and passes the source text;
`apexFilePath`, `userInput`, and `Buffer` source values are no longer
accepted. An empty string is still submitted to Salesforce for validation.

```ts
import { readFile } from 'node:fs/promises';
import { ExecuteService } from '@salesforce/apex-node';

const apexCode = await readFile(file, 'utf8');
const result = await new ExecuteService(connection).executeAnonymous({ apexCode });
```

**Blocking limitation:** the published package's `debugLevel` /
`debugCategories` options (and their `LOG_*` constants) do not exist in
the monorepo major. If your command exposes `--debug-level` or
`--category-level` style flags, do not silently drop them to make the
compile pass. Stay on the published dependency until a migration PR
verifies equivalent level, category, and default behavior against the
candidate (see the acceptance check below).

### Test suites moved to `/effect`

`TestService.buildSuite` and `TestService.getTestsInSuite` are removed
from the class (the old `TestSuiteMembershipRecord` type is gone too).
Use the Effect operations, passing your selected `Connection` explicitly:

```ts
import { buildSuite, getTestsInSuite, retrieveSuiteId } from '@salesforce/apex-node/effect';
import type { TestSuiteMembership } from '@salesforce/apex-node/effect';
```

To fetch membership by suite name, call `retrieveSuiteId(connection, suiteName)`
first and handle the missing-ID case before calling
`getTestsInSuite(connection, suiteId)`.

### Result files moved onto `TestService`

The standalone root `writeResultFiles` / `writeAsyncResultsToFile`
functions are removed. Use the class method:

```ts
await testService.writeResultFiles(result, outputDirConfig, codeCoverage, reportOptions);
```

Put report formats in `outputDirConfig.resultFormats` and extra files in
`outputDirConfig.fileInfos`. Report options are the **fourth** argument —
passing them in the `codeCoverage` position silently changes behavior.

### Payload builders keep positional class contracts

`TestService.buildSyncPayload` and `TestService.buildAsyncPayload` still
accept positional arguments on the class; you do not need to change those
call sites. Two cautions:

- The synchronous payload's test level is narrower than `TestLevel`.
  Narrow it to `'RunSpecifiedTests'` at the call site when it is a
  specified-tests run; do not cast a general `TestLevel` to it.
- If you deliberately move a payload call to `/effect`, pass the selected
  connection and a named options object, and note that it returns an
  Effect, not a Promise:

```ts
// class: service.buildAsyncPayload(level, tests, classes, suites, category, skipCoverage)
// effect:
buildAsyncPayload(connection, {
  testLevel: level,
  tests,
  classNames: classes,
  suiteNames: suites,
  category,
  skipCodeCoverage: skipCoverage
});
```

## Verify behavior, not just types

A compile pass is not a migration pass. Argument types can stay the same
while flags, defaults, or output change. On the migration branch, at
minimum:

- [ ] Run the consumer's compile/typecheck against the byte-verified
      candidate (above), from a fresh frozen-lockfile install.
- [ ] Run the existing unit tests that cover result formatting, coverage,
      and payload building. Update assertions that referenced removed
      enums/reporters; add a mixed pass/fail fixture if your JUnit or
      summary output is snapshot-tested. Note: the candidate writes an
      `outcome` property for a nonempty summary status — review that
      output change explicitly if you snapshot it.
- [ ] Exercise report file output: confirm filenames, report paths, and
      coverage files are unchanged under `writeResultFiles`.
- [ ] For anonymous execution with debug flags: verify all three cases
      against the candidate — no flag (default level), `--debug-level`,
      and repeated `--category-level` — including file and stdin input,
      flag mutual exclusion, and the returned log for each. A compile
      that drops the flags is not a pass; keep the published dependency
      until this passes.
- [ ] Where output or defaults changed without a type error, recheck the
      behavior, not just the types.

Local edits that make a disposable checkout pass do not count as a
migration: rerun the checks at the actual migration PR head before
changing the release dependency.

## If the migration blocks

Keep your release dependency on the published package. The known blockers
are the missing anonymous-Apex debug options above and any consumer whose
release source/lockfile cannot be verified against the candidate tarball.
File the blocking compile/behavior evidence on the migration work item
instead of casting around type errors — casts hide exactly the behavior
changes this major introduces.
