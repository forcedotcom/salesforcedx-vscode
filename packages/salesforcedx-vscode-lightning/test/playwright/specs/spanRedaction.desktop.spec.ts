/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { testStep } from '../utils/testStep';
import * as Clock from 'effect/Clock';

/*
 * Proves RedactingSpanProcessor scrubs a real secret out of BOTH egress files, not just in unit tests:
 *
 *   1. ~/.sf/vscode-spans/*.jsonl                    — OTLP file exporter (local sink, redacted too)
 *   2. ~/.sf/vscode-appinsights/appinsights-*.jsonl  — Breeze envelopes captured off the AppInsights
 *                                                      transport, which dev/test diverts to :3003
 *
 * (2) needs the capture server, which wireit starts for the run: lightning's `test:desktop` depends on
 * `../salesforcedx-vscode-services:spans:server` (a `service: true` script).
 *
 * The vector is `salesforcedx-vscode-core.telemetry-tag` set to an access-token-shaped value (see
 * redactionFixtures): spanTransformProcessor stamps it on every root span, and the Azure exporter
 * copies span attributes into `data.baseData.properties`. One planted value, both files, no org and no
 * failing command needed. status.message / exception events cannot be planted deterministically from
 * e2e — those paths are covered by test/unit/observability/redactingSpanProcessor.test.ts.
 */

import { runTest } from '../../runTest';
import * as Effect from 'effect/Effect';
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
  QUICK_INPUT_WIDGET,
  type SpanRow
} from '@salesforce/playwright-vscode-ext';
import * as os from 'node:os';
import { URI, Utils } from 'vscode-uri';
import packageNls from '../../../package.nls.json';
import { redactionDesktopTest as test, PLANTED_TOKEN_TAIL } from '../fixtures/redactionFixtures';

const SPANS_DIR = Utils.joinPath(URI.file(os.homedir()), '.sf', 'vscode-spans').fsPath;
const APPINSIGHTS_DIR = Utils.joinPath(URI.file(os.homedir()), '.sf', 'vscode-appinsights').fsPath;
const REDACTED = '<REDACTED ACCESS TOKEN>';

type Envelope = { data?: { baseData?: { properties?: Record<string, unknown> } } };

test('redact: planted access token -> <REDACTED ACCESS TOKEN> in span + AppInsights files', ({ page }, testInfo) =>
  runTest(
    Effect.gen(function* () {
      test.setTimeout(360_000);
      const since = yield* Clock.currentTimeMillis;

      yield* testStep(
        'workbench ready',
        Effect.gen(function* () {
          yield* Effect.promise(() => waitForVSCodeWorkbench(page));
          yield* Effect.promise(() => closeWelcomeTabs(page));
          yield* Effect.promise(() => ensureSecondarySideBarHidden(page));
          yield* Effect.promise(() => waitForWorkspaceReady(page));
        })
      );

      const videoName = [testInfo.project.name, ...testInfo.titlePath, 'span-redaction', `retry-${testInfo.retry}`]
        .join('-')
        .replaceAll(/[^a-zA-Z0-9._-]+/g, '-')
        .replaceAll(/^-+|-+$/g, '');
      yield* Effect.acquireUseRelease(
        Effect.promise(() => startVideoRecording(page, testInfo, videoName)),
        () =>
          Effect.gen(function* () {
            yield* testStep(
              'run a local, org-free command to produce a root command span',
              Effect.gen(function* () {
                const command = packageNls.lightning_generate_aura_component_text;
                yield* Effect.promise(() => verifyCommandExists(page, command, 60_000));
                yield* Effect.promise(() => executeCommandWithCommandPalette(page, command));

                const quickInput = page.locator(QUICK_INPUT_WIDGET);
                yield* Effect.promise(() => quickInput.waitFor({ state: 'visible', timeout: 30_000 }));
                yield* Effect.promise(() => page.keyboard.type('RedactionProbeCmp'));
                yield* Effect.promise(() => page.keyboard.press('Enter'));
                yield* Effect.promise(() => waitForQuickInputFirstOption(page));
                yield* Effect.promise(() => page.keyboard.press('Enter'));

                yield* Effect.promise(() =>
                  page.locator(EDITOR_WITH_URI).first().waitFor({ state: 'visible', timeout: 30_000 })
                );
              })
            );

            yield* testStep(
              'settle: let the AppInsights batch POST while the extension host is alive',
              // BatchSpanProcessor's default scheduledDelay is 5s and an immediate reload tears the host down
              // before it fires, dropping the async POST to localhost:3003. The file exporter is synchronous.
              Effect.promise(() => page.waitForTimeout(10_000))
            );

            yield* testStep(
              'reload to flush the remaining buffered spans',
              Effect.gen(function* () {
                yield* Effect.promise(() => reloadWindow(page));
                yield* Effect.promise(() => waitForVSCodeWorkbench(page));
              })
            );

            yield* testStep(
              'span file: telemetryTag redacted, raw token absent',
              Effect.gen(function* () {
                yield* Effect.promise(() =>
                  expect
                    .poll(
                      () =>
                        runTest(
                          Effect.gen(function* () {
                            const files = yield* Effect.promise(() => readJsonlFiles(SPANS_DIR, since));
                            return parseJsonlLines<SpanRow>(files).some(
                              row => row.kind === 'span' && row.attributes?.telemetryTag === REDACTED
                            );
                          })
                        ),
                      { timeout: 90_000, message: 'no span with a redacted telemetryTag reached ~/.sf/vscode-spans' }
                    )
                    .toBe(true)
                );

                const raw = (yield* Effect.promise(() => readJsonlFiles(SPANS_DIR, since))).join('\n');
                expect(raw, 'raw planted token leaked into the span file').not.toContain(PLANTED_TOKEN_TAIL);
              })
            );

            yield* testStep(
              'AppInsights envelopes: telemetryTag redacted, raw token absent',
              Effect.gen(function* () {
                yield* Effect.promise(() =>
                  expect
                    .poll(
                      () =>
                        runTest(
                          Effect.gen(function* () {
                            const files = yield* Effect.promise(() => readJsonlFiles(APPINSIGHTS_DIR, since));
                            return parseJsonlLines<Envelope>(files).some(
                              envelope => envelope.data?.baseData?.properties?.telemetryTag === REDACTED
                            );
                          })
                        ),
                      {
                        timeout: 90_000,
                        message: `no envelope with a redacted telemetryTag reached ${APPINSIGHTS_DIR} — is the spans:server wireit service running?`
                      }
                    )
                    .toBe(true)
                );

                const raw = (yield* Effect.promise(() => readJsonlFiles(APPINSIGHTS_DIR, since))).join('\n');
                expect(raw, 'raw planted token leaked into the AppInsights envelopes').not.toContain(
                  PLANTED_TOKEN_TAIL
                );
              })
            );

            // No validateNoCriticalErrors: enabling telemetry surfaces unrelated reporter network noise.
          }),
        stopRecording => Effect.promise(stopRecording)
      );
    })
  ));
