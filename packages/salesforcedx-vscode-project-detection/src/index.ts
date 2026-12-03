/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';

// No Services dependency: this watcher must run while Services is still inactive.
export const activate = (context: vscode.ExtensionContext): void => {
  const activateServices = async (uri: URI): Promise<void> => {
    const root = vscode.workspace.workspaceFolders?.[0];
    if (!root || uri.toString() !== Utils.joinPath(root.uri, 'sfdx-project.json').toString()) return;

    const services = vscode.extensions.getExtension('salesforce.salesforcedx-vscode-services');
    if (services && !services.isActive) await services.activate();
  };

  const watcher = vscode.workspace.createFileSystemWatcher('**/sfdx-project.json', false, true, true);
  context.subscriptions.push(watcher, watcher.onDidCreate(activateServices));

  // Subscribe before checking: also cover a manifest added during startup, before the watcher existed.
  const initialRoot = vscode.workspace.workspaceFolders?.[0];
  if (initialRoot) {
    // Do not await Services here: Services itself depends on this extension's activation completing.
    vscode.workspace
      .findFiles(new vscode.RelativePattern(initialRoot, 'sfdx-project.json'), null, 1)
      .then(uris => Promise.all(uris.map(activateServices)))
      .then(undefined, console.error);
  }
};
