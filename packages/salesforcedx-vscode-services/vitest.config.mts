/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { defineConfig, mergeConfig } from 'vitest/config';
import baseConfig from '../../config/vitest.base.config.mts';

// Several SDK-backed metadata fixtures replace process-wide environment, filesystem, and Salesforce SDK state.
// Running test files concurrently lets one fixture resolve another fixture's temporary org/keychain.
export default mergeConfig(baseConfig, defineConfig({ test: { fileParallelism: false } }));
