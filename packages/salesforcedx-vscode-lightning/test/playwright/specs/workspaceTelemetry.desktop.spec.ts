/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { testStep } from '../utils/testStep';
import * as Clock from 'effect/Clock';

import { runTest } from '../../runTest';
import * as Effect from 'effect/Effect';
import { expect } from '@playwright/test';
import {
  EDITOR_WITH_URI,
  executeCommandWithCommandPalette,
  openFileByName,
  parseJsonlLines,
  QUICK_INPUT_WIDGET,
  readJsonlFiles,
  SPANS_DIR,
  type SpanRow,
  waitForQuickInputFirstOption,
  waitForSpanRows
} from '@salesforce/playwright-vscode-ext';
import * as os from 'node:os';
import { URI, Utils } from 'vscode-uri';
import packageNls from '../../../package.nls.json';
import { workspaceTelemetryTest as test, WORKSPACE_TELEMETRY_TAG } from '../fixtures/workspaceTelemetryFixtures';
import { waitForAuraLspReady } from '../utils/auraLspUtils';

type AppInsightsEnvelope = {
  data?: { baseData?: { name?: string; properties?: Record<string, unknown> } };
};
type O11yEvent = { name?: string; properties?: Record<string, unknown> };

const APPINSIGHTS_DIR = Utils.joinPath(URI.file(os.homedir()), '.sf', 'vscode-appinsights').fsPath;
const O11Y_DIR = Utils.joinPath(URI.file(os.homedir()), '.sf', 'vscode-o11y').fsPath;
const COMMAND = 'sf.lightning.generate.aura.component';
const CAPTURE_SINCE = Effect.runSync(Clock.currentTimeMillis);
const readLocalSpans = () =>
  runTest(
    Effect.gen(function* () {
      return parseJsonlLines<SpanRow>(yield* Effect.promise(() => readJsonlFiles(SPANS_DIR, CAPTURE_SINCE)));
    })
  );
const readAppInsightsEvents = () =>
  runTest(
    Effect.gen(function* () {
      return parseJsonlLines<AppInsightsEnvelope>(
        yield* Effect.promise(() => readJsonlFiles(APPINSIGHTS_DIR, CAPTURE_SINCE))
      )
        .map(envelope => envelope.data?.baseData)
        .filter(event => event?.properties?.telemetryTag === WORKSPACE_TELEMETRY_TAG);
    })
  );
const readO11yEvents = () =>
  runTest(
    Effect.gen(function* () {
      return parseJsonlLines<O11yEvent>(yield* Effect.promise(() => readJsonlFiles(O11Y_DIR, CAPTURE_SINCE))).filter(
        event => event.properties?.telemetryTag === WORKSPACE_TELEMETRY_TAG
      );
    })
  );

test('workspace handlers stay in local traces but not App Insights or O11y', ({ page }) =>
  runTest(
    Effect.gen(function* () {
      test.setTimeout(240_000);

      yield* testStep(
        'exercise workspace handlers through Aura language-server indexing',
        Effect.gen(function* () {
          yield* Effect.promise(() => openFileByName(page, 'WorkspaceTelemetry.cmp'));
          yield* waitForAuraLspReady(page);

          const rows = yield* Effect.promise(() =>
            waitForSpanRows(
              readLocalSpans,
              spans =>
                spans.some(
                  span =>
                    span.name === 'WorkspaceHandler.readFile' &&
                    span.attributes?.telemetryTag === WORKSPACE_TELEMETRY_TAG
                ),
              'this session’s workspace/readFile span in local tracing'
            )
          );
          const handlers = rows.filter(
            span =>
              span.name?.startsWith('WorkspaceHandler.') && span.attributes?.telemetryTag === WORKSPACE_TELEMETRY_TAG
          );
          expect(handlers.length, 'real workspace requests must produce local spans').toBeGreaterThan(0);
          handlers.forEach(span => {
            expect(span.parentSpanId, `${span.name} must be parentless`).toBe('');
            expect(span.attributes?.telemetryIgnore, `${span.name} must opt out of production telemetry`).toBe(true);
          });
        })
      );

      yield* testStep(
        'export a later command as a positive control for both production exporters',
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            executeCommandWithCommandPalette(page, packageNls.lightning_generate_aura_component_text)
          );
          yield* Effect.promise(() => page.locator(QUICK_INPUT_WIDGET).waitFor({ state: 'visible' }));
          yield* Effect.promise(() => page.keyboard.type('TelemetryExportControl'));
          yield* Effect.promise(() => page.keyboard.press('Enter'));
          yield* Effect.promise(() => waitForQuickInputFirstOption(page));
          yield* Effect.promise(() => page.keyboard.press('Enter'));
          yield* Effect.promise(() =>
            expect(
              page.locator(`${EDITOR_WITH_URI}[data-uri$="TelemetryExportControl.cmp"]`).first(),
              'the control command must finish creating its component'
            ).toBeVisible()
          );

          // A later span from the same extension proves both batch exporters have processed the earlier handlers.
          yield* Effect.promise(() =>
            expect
              .poll(
                () =>
                  runTest(
                    Effect.gen(function* () {
                      return (yield* Effect.promise(() => readAppInsightsEvents())).some(
                        event => event?.name === COMMAND
                      );
                    })
                  ),
                {
                  timeout: 90_000,
                  message: 'the command must reach the real App Insights exporter and local HTTP capture server'
                }
              )
              .toBe(true)
          );
          yield* Effect.promise(() =>
            expect
              .poll(
                () =>
                  runTest(
                    Effect.gen(function* () {
                      return (yield* Effect.promise(() => readO11yEvents())).some(event => event.name === COMMAND);
                    })
                  ),
                {
                  timeout: 90_000,
                  message: 'the command must reach the real O11y exporter and local HTTP capture server'
                }
              )
              .toBe(true)
          );
        })
      );

      yield* testStep(
        'neither production payload contains workspace-handler spans',
        Effect.gen(function* () {
          expect(
            (yield* Effect.promise(() => readAppInsightsEvents())).filter(event =>
              event?.name?.startsWith('WorkspaceHandler.')
            ),
            'App Insights must exclude workspace-handler spans'
          ).toEqual([]);
          expect(
            (yield* Effect.promise(() => readO11yEvents())).filter(event =>
              event.name?.startsWith('WorkspaceHandler.')
            ),
            'O11y must exclude workspace-handler spans'
          ).toEqual([]);
        })
      );
    })
  ));
