/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as MutableRef from 'effect/MutableRef';
import { type ExtensionContext, workspace } from 'vscode';
import type { BaseLanguageClient } from 'vscode-languageclient';
import type { LanguageClient as BrowserLanguageClient } from 'vscode-languageclient/browser';
import {
  LanguageClient,
  type LanguageClientOptions,
  type ServerOptions,
  TransportKind
} from 'vscode-languageclient/node';
import { Utils } from 'vscode-uri';
import * as codeCompletion from './codeCompletion';
import * as queryValidation from './queryValidation';

const languageClient = MutableRef.make<BaseLanguageClient | undefined>(undefined);

const buildClientOptions = (): LanguageClientOptions => ({
  documentSelector: [{ language: 'soql' }],
  synchronize: {
    configurationSection: 'soql',
    fileEvents: workspace.createFileSystemWatcher('**/*.soql')
  },
  middleware: codeCompletion.middleware
});

const createLanguageClient = (extensionContext: ExtensionContext) => {
  // esbuild replaces the platform value so the unused transport is removed from the bundle.
  // @effect-diagnostics-next-line processEnv:off
  if (process.env.ESBUILD_PLATFORM === 'web') {
    // In the web bundle, esbuild aliases vscode-languageclient/node -> /browser, so LanguageClient
    // is the browser version at runtime. Cast to get the correct browser constructor signature.
    const workerUri = Utils.joinPath(extensionContext.extensionUri, 'dist', 'serverWorker.js');
    const worker = new Worker(workerUri.toString(true));
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return new (LanguageClient as unknown as typeof BrowserLanguageClient)(
      'soql-language-server',
      'SOQL Language Server',
      buildClientOptions(),
      worker
    );
  }

  const module = extensionContext.asAbsolutePath('dist/server.js');
  const serverOptions: ServerOptions = {
    run: { module, transport: TransportKind.ipc },
    debug: { module, transport: TransportKind.ipc }
  };
  return new LanguageClient('soql-language-server', 'SOQL Language Server', serverOptions, buildClientOptions());
};

export const startLanguageClient = Effect.fn('startLanguageClient')(function* (extensionContext: ExtensionContext) {
  const client = queryValidation.init(createLanguageClient(extensionContext));
  MutableRef.set(languageClient, client);
  yield* Effect.tryPromise(() => client.start());
  yield* queryValidation.afterStart(client);
});

export const stopLanguageClient = (): Thenable<void> | undefined => MutableRef.get(languageClient)?.stop();
