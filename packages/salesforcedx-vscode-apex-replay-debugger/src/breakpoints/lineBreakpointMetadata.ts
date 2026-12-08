/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { URI } from 'vscode-uri';
import { LineBreakpointMetadataService } from '../services/lineBreakpointMetadataService';
import { getRuntime } from '../services/runtime';

export const refreshLineBreakpointMetadata = (uri: URI) =>
  getRuntime().runPromise(LineBreakpointMetadataService.use(service => service.refresh(uri)));
