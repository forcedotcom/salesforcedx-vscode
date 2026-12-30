/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { defineConfig } from 'vitest/config';
import unitConfig from './vitest.config.mts';

export default defineConfig({
  ...unitConfig,
  test: {
    ...unitConfig.test,
    include: ['test/integration/**/*.test.ts'],
    coverage: { ...unitConfig.test?.coverage, reportsDirectory: 'test/integration/coverage' }
  }
});
