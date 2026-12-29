/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { WorkspaceType } from '@salesforce/salesforcedx-lightning-lsp-common';
import { getLanguageService } from 'vscode-html-languageservice';
import { createConnection, BrowserMessageReader, BrowserMessageWriter } from 'vscode-languageserver/browser';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { AuraDataProvider } from './auraDataProvider';
import ComponentIndexer from './componentIndexer';
import { LWCDataProvider } from './lwcDataProvider';
import { LwcServer } from './lwcServer';

const reindexComponents = async (server: LwcServer, workspaceType: WorkspaceType): Promise<void> => {
  if (!server.componentIndexer) return;
  server.componentIndexer = new ComponentIndexer({
    workspaceRoot: server.workspaceRoots[0],
    fileSystemAccessor: server.fileSystemAccessor,
    workspaceType,
    workspaceFolderUri: server.workspaceFolders[0]?.uri
  });
  await server.componentIndexer.init();
  server.lwcDataProvider = new LWCDataProvider({ indexer: server.componentIndexer });
  server.auraDataProvider = new AuraDataProvider({ indexer: server.componentIndexer });
  server.languageService = getLanguageService({
    customDataProviders: [server.lwcDataProvider, server.auraDataProvider],
    useDefaultDataProvider: false
  });
};

// The browser only syncs opened documents. Reindex to discover newly downloaded components.
const onDocumentOpened = (server: LwcServer, document: TextDocument, workspaceType: WorkspaceType): void => {
  if (/\/lwc\/[^/]+\/[^/]+\.(html|js|ts)$/i.test(document.uri)) {
    void reindexComponents(server, workspaceType);
  }
};

export const createBrowserServer = (): LwcServer =>
  new LwcServer(
    createConnection(new BrowserMessageReader(globalThis), new BrowserMessageWriter(globalThis)),
    onDocumentOpened
  );
