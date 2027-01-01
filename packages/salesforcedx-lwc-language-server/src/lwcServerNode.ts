/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { createConnection } from 'vscode-languageserver/node';

import { LwcServer } from './lwcServer';

export const createNodeServer = (): LwcServer => new LwcServer(createConnection());
