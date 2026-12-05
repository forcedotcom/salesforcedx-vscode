/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { code2ProtocolConverter } from '@salesforce/effect-ext-utils';
import type { AuraMarkupConfiguration } from '@salesforce/salesforcedx-aura-language-server/configuration';
import type { WorkspaceType } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Effect from 'effect/Effect';
import { workspace } from 'vscode';
import type { LanguageClientOptions } from 'vscode-languageclient';
import { URI, Utils } from 'vscode-uri';

export const createLanguageClient = Effect.fn('aura:createLanguageClient')(function* (
  extensionUri: URI,
  workspaceType: WorkspaceType,
  configuration: AuraMarkupConfiguration
) {
  const clientOptions: LanguageClientOptions = {
    documentSelector: [
      ...new Set(['file', ...(workspace.workspaceFolders?.map(folder => folder.uri.scheme) ?? [])])
    ].flatMap(scheme =>
      ['aura', 'html'].map(language => ({ language, scheme, pattern: '**/*.{cmp,app,intf,evt,design,auradoc,tokens}' }))
    ),
    initializationOptions: { workspaceType, ...configuration },
    synchronize: { configurationSection: ['html', 'css'] },
    uriConverters: { code2Protocol: code2ProtocolConverter, protocol2Code: URI.parse }
  };
  // esbuild substitutes this literal before bundling; Config would retain the Node client in web builds.
  // @effect-diagnostics-next-line effect/processEnvInEffect:off
  if (process.env.ESBUILD_PLATFORM === 'web') {
    const browser = yield* Effect.tryPromise(() => import('./languageClientBrowser.js'));
    return yield* browser.createBrowserClient(
      Utils.joinPath(extensionUri, 'dist/web/auraServer.js').toString(),
      clientOptions
    );
  } else {
    const node = yield* Effect.tryPromise(() => import('./languageClientNode.js'));
    return yield* node.createNodeClient(Utils.joinPath(extensionUri, 'dist/auraServer.js').fsPath, clientOptions);
  }
});
