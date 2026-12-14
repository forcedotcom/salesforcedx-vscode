/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import {
  BrowserMessageReader,
  BrowserMessageWriter,
  createConnection as createBrowserConnection
} from 'vscode-languageserver/browser';
import { type Connection, createConnection as createNodeConnection } from 'vscode-languageserver/node';
import { registerVisualforceServer } from './registerVisualforceServer';

// Web uses the worker transport; Node uses the default IPC/stdio transport.
const connection: Connection =
  // @effect-diagnostics-next-line effect/processEnv:off
  process.env.ESBUILD_PLATFORM === 'web'
    ? createBrowserConnection(new BrowserMessageReader(globalThis), new BrowserMessageWriter(globalThis))
    : createNodeConnection();

console.log = connection.console.log.bind(connection.console);
console.error = connection.console.error.bind(connection.console);

registerVisualforceServer(connection);
connection.listen();
