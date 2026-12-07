/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// eslint-disable-next-line local/no-runtime-vscode-import -- This fixture runs in the extension host, not the Playwright runner.
import * as vscode from 'vscode';
import { Utils } from 'vscode-uri';

/** Observe real replay launches without replacing the debugger or its services. */
export const activate = async (context: vscode.ExtensionContext) => {
  const workspace = vscode.workspace.workspaceFolders![0];
  const sessions: vscode.DebugSession['configuration'][] = [];
  const extensionPaths = [
    'salesforce.salesforcedx-vscode-apex-replay-debugger',
    'salesforce.salesforcedx-vscode-services'
  ].map(id => vscode.extensions.getExtension(id)!.extensionPath);
  const writeSessions = () =>
    vscode.workspace.fs.writeFile(
      Utils.joinPath(workspace.uri, '.quick-launch-sessions.json'),
      new TextEncoder().encode(JSON.stringify({ extensionPaths, sessions }))
    );
  context.subscriptions.push(
    vscode.debug.onDidStartDebugSession(async session => {
      if (session.type !== 'apex-replay') return;
      sessions.push(session.configuration);
      await writeSessions();
    })
  );
  await writeSessions();
};
