/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { testStep } from '../utils/testStep';

/*
 * DIAGNOSTIC spec: run a Services-backed Aura creator with Core loaded for org identity,
 * then dump what the telemetry pipeline emits and — when local capture servers are
 * running — verify the actual on-the-wire payloads.
 *
 * The real telemetry is the services observability pipeline (Effect spans). ONE enriched span feeds
 * multiple exporters (spansNode.ts): the file exporter, the O11y exporter, and the AppInsights
 * exporter. What this spec observes:
 *
 *   1. Span file (always on)       → ~/.sf/vscode-spans/*.jsonl  (enableFileTraces; synchronous, always captured)
 *   2. AppInsights Breeze envelopes → POST http://localhost:3003/v2.1/track  → ~/.sf/vscode-appinsights/appinsights-*.jsonl
 *
 * (2) requires the capture server to be running, else the async POST is dropped:
 *   npm run spans:server -w salesforcedx-vscode-services   # AppInsights on :3003
 * In dev/test the AppInsights transport auto-diverts to :3003 (appInsights.ts isLocalDivertMode force-enables
 * telemetry — provably cannot reach Azure). Verified envelopes carry the command span
 * (sf.lightning.generate.aura.component) with full org identity incl. orgEdition.
 *
 * O11y default transport POSTs THROUGH the org connection (getConnectionMethod().requestPost →
 * /services/data/vXX/connect/proxy/ui-telemetry), so with an org present it is not seen at O11Y_ENDPOINT.
 * But its payload is provably the SAME enriched span: o11ySpanExporter builds
 * { name: span.name, properties: convertAttributes(span.attributes) + identity } from the exact span
 * dumped below. So the span dump IS the O11y payload; only the transport (org proxy) differs.
 * Escape hatch: set O11Y_ENDPOINT to force both paths (OTEL exporter + legacy O11yReporter) to POST
 * directly to that endpoint, skipping the org proxy — see the o11y:debug server on :3002.
 *
 * The legacy class reporters (AppInsights/O11yReporter/TelemetryFile in utils-vscode) are INERT in
 * dev/test (determineReporters returns only TelemetryFile, gated on an undeclared localTelemetryLogging
 * setting) — best-effort dumped at the end, normally empty. Exception: O11Y_ENDPOINT forces the legacy
 * O11yReporter live in dev/test.
 *
 * The fixture flips telemetry.telemetryLevel back to 'all' and launches against a minimal org so
 * org-identity props (orgId, isScratch, orgEdition, …) populate on the enriched root spans.
 */

import { runTest } from '../../runTest';
import { expect } from '@playwright/test';
import {
  closeWelcomeTabs,
  ensureSecondarySideBarHidden,
  executeCommandWithCommandPalette,
  reloadWindow,
  startVideoRecording,
  verifyCommandExists,
  waitForQuickInputFirstOption,
  waitForVSCodeWorkbench,
  waitForWorkspaceReady,
  readJsonlFiles,
  parseJsonlLines,
  EDITOR_WITH_URI,
  QUICK_INPUT_WIDGET
} from '@salesforce/playwright-vscode-ext';
import * as FileSystem from '@effect/platform/FileSystem';
import * as Clock from 'effect/Clock';
import * as Schema from 'effect/Schema';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import * as Schedule from 'effect/Schedule';
import * as os from 'node:os';
import { URI, Utils } from 'vscode-uri';
import packageNls from '../../../package.nls.json';
import { telemetryDesktopTest as test } from '../fixtures/telemetryFixtures';

const SPANS_DIR = Utils.joinPath(URI.file(os.homedir()), '.sf', 'vscode-spans').fsPath;
const CORE_TELEMETRY_FILE = 'salesforcedx-vscode-core-telemetry.json';
const CAPTURE_SINCE = Effect.runSync(Clock.currentTimeMillis);

type SpanRow = { kind?: string; name?: string; attributes?: Record<string, unknown>; durationMs?: number };

// The core ext and lightning ext each bundle their own services SDK, so each writes to its OWN
// timestamped {SPANS_DIR}/*.jsonl. And BatchSpanProcessor buffers — a root command span isn't on
// disk until an interval flush or (reliably) window reload/deactivate. So: reload first, then read
// the UNION of this run's span files rather than guessing a single newest one.
// Historical local traces can total gigabytes; do not load them into the test worker.
const readAllSpanRows = (): Promise<SpanRow[]> =>
  runTest(
    Effect.gen(function* () {
      return parseJsonlLines<SpanRow>(yield* Effect.promise(() => readJsonlFiles(SPANS_DIR, CAPTURE_SINCE))).filter(
        row => row.kind === 'span'
      );
    })
  );

class NotReadyError extends Schema.TaggedError<NotReadyError>()('NotReadyError', { message: Schema.String }) {}

const waitFor = Effect.fn('telemetry.waitFor')(function* <A>(
  read: () => Promise<A>,
  predicate: (a: A) => boolean,
  message: string
) {
  return yield* Effect.tryPromise({ try: read, catch: () => new NotReadyError({ message }) }).pipe(
    Effect.filterOrFail(predicate, () => new NotReadyError({ message })),
    Effect.retry(Schedule.spaced(Duration.seconds(1))),
    Effect.timeout(Duration.seconds(90))
  );
});

// TelemetryFile writes a trailing-comma-separated list of pretty JSON objects (not valid JSON as a
// whole). Wrap in [] and strip the trailing comma to parse the events it captured.
const readTelemetryFileEvents = (workspaceDir: string) =>
  runTest(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const raw = yield* fs
        .readFileString(Utils.joinPath(URI.file(workspaceDir), CORE_TELEMETRY_FILE).fsPath)
        .pipe(
          Effect.catchTag('SystemError', error =>
            error.reason === 'NotFound' ? Effect.succeed('') : Effect.fail(error)
          )
        );
      if (raw.trim().length === 0) return [];
      return yield* Schema.decodeUnknown(
        Schema.parseJson(
          Schema.Array(
            Schema.Struct({
              command: Schema.String,
              data: Schema.Record({ key: Schema.String, value: Schema.Unknown })
            })
          )
        )
      )(`[${raw.trim().replace(/,\s*$/, '')}]`);
    })
  );

test('telemetry output: o11y spans + AppInsights-shape events from a core-dependent command', ({
  page,
  workspaceDir
}, testInfo) =>
  runTest(
    Effect.gen(function* () {
      test.setTimeout(360_000);

      yield* testStep(
        'workbench ready',
        Effect.gen(function* () {
          yield* Effect.promise(() => waitForVSCodeWorkbench(page));
          yield* Effect.promise(() => closeWelcomeTabs(page));
          yield* Effect.promise(() => ensureSecondarySideBarHidden(page));
          yield* Effect.promise(() => waitForWorkspaceReady(page));
        })
      );

      const videoName = [testInfo.project.name, ...testInfo.titlePath, 'telemetry-output', `retry-${testInfo.retry}`]
        .join('-')
        .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
        .replaceAll(/^-+|-+$/g, '');
      yield* Effect.acquireUseRelease(
        Effect.promise(() => startVideoRecording(page, testInfo, videoName)),
        () =>
          Effect.gen(function* () {
            yield* testStep(
              'run a core-backed command (Create Aura Component)',
              Effect.gen(function* () {
                const command = packageNls.lightning_generate_aura_component_text;
                yield* Effect.promise(() => verifyCommandExists(page, command, 60_000));
                yield* Effect.promise(() => executeCommandWithCommandPalette(page, command));

                const quickInput = page.locator(QUICK_INPUT_WIDGET);
                yield* Effect.promise(() => quickInput.waitFor({ state: 'visible', timeout: 30_000 }));
                yield* Effect.promise(() => page.keyboard.type('TelemetryProbeCmp'));
                yield* Effect.promise(() => page.keyboard.press('Enter'));
                yield* Effect.promise(() => waitForQuickInputFirstOption(page));
                yield* Effect.promise(() => page.keyboard.press('Enter'));

                yield* Effect.promise(() =>
                  page.locator(EDITOR_WITH_URI).first().waitFor({ state: 'visible', timeout: 30_000 })
                );
              })
            );

            yield* testStep(
              'wait for the completed command span before reload',
              waitFor(
                readAllSpanRows,
                rows =>
                  rows.some(
                    row =>
                      row.name === 'sf.lightning.generate.aura.component' && row.attributes?.telemetryTag === 'e2e-test'
                  ),
                'Aura command span not flushed yet'
              ).pipe(Effect.asVoid)
            );

            yield* testStep(
              'reload to flush buffered spans + class-telemetry (deactivationEvent)',
              Effect.gen(function* () {
                // Reload ends the extension scopes: services flushes its BatchSpanProcessor buffer to
                // ~/.sf/vscode-spans/*.jsonl, and core's deactivate() calls sendExtensionDeactivationEvent() +
                // dispose(), flushing TelemetryFile's buffer to {workspace}/salesforcedx-vscode-core-telemetry.json.
                yield* Effect.promise(() => reloadWindow(page));
                yield* Effect.promise(() => waitForVSCodeWorkbench(page));
              })
            );

            yield* testStep(
              'dump o11y spans + org-identity attributes',
              Effect.gen(function* () {
                // The default-org ref that stamps org-identity is populated asynchronously (maybeUpdateDefaultOrgRef
                // runs in a forkDaemon after the first connection), and only core's SDK ever connects to the org —
                // lightning's command span never carries orgId. So wait for the orgId-bearing root span (a core span
                // like workspaceOrgShape.getOrgShape) to flush, not merely for any span.
                // Also require telemetryTag 'e2e-test': the union covers every *.jsonl in SPANS_DIR, including
                // spanRedaction.desktop.spec.ts's spans, which plant a different tag on purpose.
                const isThisSpec = (s: SpanRow): boolean =>
                  isNotUndefined(s.attributes?.orgId) && s.attributes?.telemetryTag === 'e2e-test';
                const rows = yield* waitFor(
                  () => readAllSpanRows(),
                  r => r.some(isThisSpec),
                  'no orgId-enriched o11y span flushed yet'
                );

                const spanNames = [...new Set(rows.map(s => s.name))].toSorted();
                yield* Effect.log('=== O11Y SPAN NAMES THIS SESSION ===');
                yield* Effect.log(spanNames);

                // Org-identity is enriched ONLY onto ROOT spans by spanTransformProcessor (`!span.parentSpanContext`).
                // Child spans carry no orgId. So target a span that actually has orgId — prefer the command span.
                const orgAttrKeys = [
                  'orgId',
                  'devHubOrgId',
                  'isScratch',
                  'isSandbox',
                  'tracksSource',
                  'orgEdition',
                  'telemetryTag',
                  'cliId',
                  'webUserId'
                ];
                const commandSpan = rows.find(
                  s => s.name === 'sf.lightning.generate.aura.component' && s.attributes?.telemetryTag === 'e2e-test'
                );
                // Prefer the command span IF it carries orgId (it does once the default-org ref is populated), else
                // fall back to any orgId-bearing root span of THIS spec (e.g. core's workspaceOrgShape.getOrgShape).
                const enriched = isNotUndefined(commandSpan?.attributes?.orgId) ? commandSpan : rows.find(isThisSpec);
                const orgAttrs: Record<string, unknown> = Object.fromEntries(
                  orgAttrKeys.map(k => [k, enriched?.attributes?.[k]] as const).filter(([, v]) => isNotUndefined(v))
                );
                yield* Effect.log('=== O11Y ORG-IDENTITY ATTRIBUTES (from span:', enriched?.name, ') ===');
                yield* Effect.log(orgAttrs);

                // The FULL attribute set on this enriched span is exactly what the downstream exporters send. The
                // O11y exporter AND the AppInsights exporter (ApplicationInsightsNodeExporter) both consume the
                // same enriched span (see spansNode.ts); the common.* keys exist for the AppInsights side. In
                // dev/test AppInsights diverts over HTTP to localhost:3003 — run `npm run spans:server
                // -w salesforcedx-vscode-services` to capture the actual Breeze envelopes to ~/.sf/vscode-appinsights/.
                yield* Effect.log('=== FULL ENRICHED SPAN ATTRIBUTES (what O11y AND AppInsights receive) ===');
                yield* Effect.log(enriched?.attributes);

                yield* Effect.log('=== O11Y COMMAND SPAN (sf.lightning.generate.aura.component) ===');
                yield* Effect.log(commandSpan ?? 'not flushed to file this run');

                expect(enriched?.attributes?.telemetryTag, 'e2e spans should carry the telemetry-tag').toBe('e2e-test');
                expect(orgAttrs.orgId, 'org-identity should populate on the enriched root span').toBeDefined();
              })
            );

            yield* testStep(
              'dump legacy class-reporter events (TelemetryFile), if any',
              Effect.gen(function* () {
                // The legacy class-based reporters (AppInsights/O11yReporter/TelemetryFile in utils-vscode) are
                // INERT in dev/test: determineReporters returns only TelemetryFile, gated on localTelemetryLogging,
                // and even that setting is undeclared in package.json. So this file is usually absent. Best-effort
                // dump — do NOT fail the run on its absence; the span pipeline above is the source of truth.
                const events = yield* Effect.promise(() => readTelemetryFileEvents(workspaceDir));
                yield* Effect.log('=== LEGACY TelemetryFile EVENTS (salesforcedx-vscode-core-telemetry.json) ===');
                yield* Effect.log(events.length > 0 ? events : 'none — legacy class reporters inert in test mode');
              })
            );

            // No validateNoCriticalErrors: this is a diagnostic dump, not a product-behavior assertion, and
            // enabling telemetry can surface unrelated network noise from the reporters.
          }),
        stopRecording => Effect.promise(stopRecording)
      );
    })
  ));
