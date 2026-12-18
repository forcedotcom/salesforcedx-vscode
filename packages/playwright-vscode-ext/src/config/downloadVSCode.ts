/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { downloadDesktopVSCode } from './desktopVSCode';

/**
 * Global setup function that downloads VS Code before tests run.
 * This prevents simultaneous downloads when multiple workers start.
 */
export default async (): Promise<void> => {
  await downloadDesktopVSCode();
};
