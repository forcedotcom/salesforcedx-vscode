/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { WriteFile } from './applyEditHandler';
import type { LwcClientInitializationOptions } from './clientOptions.js';
import { URI, Utils } from 'vscode-uri';

// Conditionally export the appropriate language client based on platform.
// Use dynamic imports to avoid bundling Node.js-specific code in web mode.
export const createLanguageClient = async (
  extensionUri: URI,
  initializationOptions: LwcClientInitializationOptions,
  writeFile: WriteFile,
  packageDirectoryUris?: URI[]
) => {
  const base = URI.from(extensionUri);
  // Esbuild replaces this constant to remove the other platform's client.
  // @effect-diagnostics-next-line processEnv:off
  if (process.env.ESBUILD_PLATFORM === 'web') {
    const serverPath = Utils.joinPath(base, 'dist', 'web', 'lwcServer.js').toString();
    const { createLanguageClient: createWebLanguageClient } = await import('./web.js');
    return createWebLanguageClient(serverPath, initializationOptions, writeFile, packageDirectoryUris);
  } else {
    const serverPath = Utils.joinPath(base, 'dist', 'lwcServer.js').fsPath;
    const { createLanguageClient: createNodeLanguageClient } = await import('./node.js');
    return createNodeLanguageClient(serverPath, initializationOptions, writeFile, packageDirectoryUris);
  }
};
