/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { componentFromDirectory, componentFromFile } from '../src/util/componentUtil';

it.each([
  ['/project/aura/Card/Card.cmp', true, 'c:Card'],
  ['C:\\project\\components\\company\\Card\\Card.cmp', false, 'company:Card'],
  ['memfs://authority/project/components/company/Card/Card.cmp', false, 'company:Card'],
  ['/project/aura/Card/CardController.js', true, null]
])('preserves public component naming for %s', (file, sfdxProject, expected) => {
  expect(componentFromFile(file, sfdxProject)).toBe(expected);
});

it('names remote namespace directories without losing their parent', () => {
  expect(componentFromDirectory('vscode-remote://authority/project/components/company/Card', false)).toBe(
    'company:Card'
  );
});
