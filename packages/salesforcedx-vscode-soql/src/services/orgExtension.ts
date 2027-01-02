/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { isNotUndefined } from 'effect/Predicate';
import * as vscode from 'vscode';

export const isOrgExtensionInstalled = (): boolean =>
  isNotUndefined(vscode.extensions.getExtension('salesforce.salesforcedx-vscode-org'));
