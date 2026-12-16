/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { createConnection, IPCMessageReader, IPCMessageWriter } from 'vscode-languageserver/node';
import { registerAuraMarkupServer } from './auraServer';

const connection = createConnection(new IPCMessageReader(process), new IPCMessageWriter(process));
registerAuraMarkupServer(connection);
connection.listen();
