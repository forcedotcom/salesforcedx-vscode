/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import configuration from '../../eslint.config.mjs';
import { fileURLToPath } from 'node:url';

const basePath = fileURLToPath(new URL('../../', import.meta.url));
export default configuration.map(entry => ({ ...entry, basePath }));
