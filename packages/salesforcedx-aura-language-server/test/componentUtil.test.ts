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
  ['/project/aura/Card#?%20/Card#?%20.cmp', true, 'c:Card#?%20'],
  ['C:\\project\\company\\Card#%20\\Card#%20.cmp', false, 'company:Card#%20'],
  ['memfs:/project/company/Card%23%3F%2520/Card%23%3F%2520.cmp?query#fragment', false, 'company:Card#?%20'],
  ['/project/aura/Card/CardController.js', true, null]
])('preserves public component naming for %s', (file, sfdxProject, expected) => {
  expect(componentFromFile(file, sfdxProject)).toBe(expected);
});

it.each([
  ['vscode-remote://authority/project/components/company/Card', 'company:Card'],
  ['project/company/Card#?%20', 'company:Card#?%20'],
  ['file:///project/company/Card%23%3F%20?query#fragment', 'company:Card#? ']
])('names the component directory %s', (directory, expected) => {
  expect(componentFromDirectory(directory, false)).toBe(expected);
});
