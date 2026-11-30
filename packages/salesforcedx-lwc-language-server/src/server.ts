/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import ServerBrowser from './lwcServerBrowser';
import ServerNode from './lwcServerNode';

// Esbuild replaces this constant to remove the other platform's server.
// @effect-diagnostics-next-line effect/processEnv:off
const server = process.env.ESBUILD_PLATFORM === 'web' ? new ServerBrowser() : new ServerNode();
server.listen();
