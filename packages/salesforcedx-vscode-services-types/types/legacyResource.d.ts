/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Resource as Available } from '#available-legacy-resource';
import type { Resource as Bundled } from './bundledResource';

/**
 * Preserve the consumer's native V3 identifier; V4 Resource is a Context service without this brand.
 * @public Referenced by the generated public Services declaration.
 */
export type Resource = Available extends { readonly _: symbol } ? Available : Bundled;
