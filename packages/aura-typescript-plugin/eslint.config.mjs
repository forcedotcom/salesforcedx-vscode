/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { fileURLToPath } from 'node:url';
import root from '../../eslint.config.mjs';

const basePath = fileURLToPath(new URL('../../', import.meta.url));
export default root.map(config => ({ ...config, basePath }));
