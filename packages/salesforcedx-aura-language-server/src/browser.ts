/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { BrowserMessageReader, BrowserMessageWriter, createConnection } from 'vscode-languageserver/browser';
import { registerAuraMarkupServer } from './auraServer';

const connection = createConnection(new BrowserMessageReader(self), new BrowserMessageWriter(self));
registerAuraMarkupServer(connection);
connection.listen();
