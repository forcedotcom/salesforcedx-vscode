/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { path as platformPath } from '@salesforce/effect-ext-utils/path';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';

const { isAbsolute } = platformPath;

expect.extend({
  toExist: async (path: string) => {
    try {
      await vscode.workspace.fs.stat(URI.file(path));
      return {
        message: () => `expected ${path} not to exist`,
        pass: true
      };
    } catch {
      return {
        message: () => `expected ${path} to exist`,
        pass: false
      };
    }
  },
  toBeAbsolutePath: (path: string) => {
    const pass = isAbsolute(path);
    return pass
      ? {
          message: () => `expected ${path} not to be absolute`,
          pass: true
        }
      : {
          message: () => `expected ${path} to be absolute`,
          pass: false
        };
  }
});
