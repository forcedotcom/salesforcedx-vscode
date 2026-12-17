/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['scripts/**/*.test.ts', 'scripts/*.test.mts', 'scripts/shared/*.test.mts'],
    // Script tests spawn Node, Git, and shell processes; serial files prevent transient resource contention from
    // exceeding Vitest's per-test timeout on otherwise fast subprocess checks.
    fileParallelism: false
  }
});
