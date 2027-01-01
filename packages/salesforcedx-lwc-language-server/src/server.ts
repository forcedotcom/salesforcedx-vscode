/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { createBrowserServer } from './lwcServerBrowser';
import { createNodeServer } from './lwcServerNode';

// Esbuild replaces this constant to remove the other platform's server.
// @effect-diagnostics-next-line processEnv:off
const server = process.env.ESBUILD_PLATFORM === 'web' ? createBrowserServer() : createNodeServer();
server.listen();
