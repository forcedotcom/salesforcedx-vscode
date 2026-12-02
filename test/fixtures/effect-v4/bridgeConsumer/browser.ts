/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
export { basicConformance } from './basic.js';
import { basicConformance } from './basic.js';
export const observed = await basicConformance();
import { sdkConformance } from './sdk.js';
export const sdkObserved = await sdkConformance();
