/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { defineConfig, devices } from '@playwright/test';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';

const isCI = Config.string('CI').pipe(Config.withDefault(undefined), Config.map(Boolean), Effect.runSync);

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  forbidOnly: isCI,
  workers: 1,
  reporter: 'line',
  outputDir: '../../test-results/browser',
  use: {
    ...devices['Desktop Chrome'],
    headless: true,
    trace: isCI ? 'on' : 'retain-on-failure'
  }
});
