/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { join } from 'node:path';
import { RuleTester } from '@typescript-eslint/rule-tester';
import { it } from 'vitest';
import { noUriFsPath } from '../src/noUriFsPath';

const filename = join(__dirname, 'uriFsPathSubject.ts');
const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      projectService: { allowDefaultProject: ['uriFsPathSubject.ts'] },
      tsconfigRootDir: __dirname
    }
  }
});
RuleTester.it = (name, callback) => it(name, callback, 30_000);

const imports = `
import type { Uri } from 'vscode';
import type { URI } from '../../salesforcedx-vscode-services/node_modules/vscode-uri';
`;

ruleTester.run('no-uri-fs-path', noUriFsPath, {
  valid: [
    {
      filename,
      code: `
class URI { readonly fsPath = '/tmp'; }
new URI().fsPath;
const { fsPath } = { fsPath: '/tmp' };
`
    },
    {
      filename,
      code: `${imports}
declare const uri: Uri;
declare function spawnNative(path: string): void;
// eslint-disable-next-line @rule-tester/no-uri-fs-path -- Native process requires a filesystem path.
spawnNative(uri.fsPath);
uri.path;
`
    }
  ],
  invalid: [
    {
      filename,
      code: `${imports}
declare const vscodeUri: Uri;
declare const libraryUri: URI | undefined;
vscodeUri.fsPath;
libraryUri?.['fsPath'];
const { fsPath: nativePath } = vscodeUri;
`,
      errors: [{ messageId: 'useUri' }, { messageId: 'useUri' }, { messageId: 'useUri' }],
      output: null
    }
  ]
});
