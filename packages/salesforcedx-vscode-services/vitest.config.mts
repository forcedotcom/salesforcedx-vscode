/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { defineConfig, mergeConfig } from 'vitest/config';
import baseConfig from '../../config/vitest.base.config.mts';

// Native os.homedir() reads the process environment, not a thread's copy of process.env.
export default mergeConfig(baseConfig, defineConfig({ test: { pool: 'forks', env: { SF_DISABLE_LOG_FILE: 'true' } } }));
