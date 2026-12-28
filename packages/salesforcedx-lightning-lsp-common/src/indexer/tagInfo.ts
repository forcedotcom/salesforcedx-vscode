/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

export const getComponentLibraryLink = (name: string | undefined): string =>
  `[View in Component Library](https://developer.salesforce.com/docs/component-library/bundle/${name})`;
