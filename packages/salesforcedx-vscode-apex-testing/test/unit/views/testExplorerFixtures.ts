/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as vscode from 'vscode';
import type { URI } from 'vscode-uri';

const parents = new WeakMap<vscode.TestItem, vscode.TestItem>();

const testItemCollection = (
  items: Map<string, vscode.TestItem>,
  parent?: vscode.TestItem
): vscode.TestItemCollection => {
  const add = (item: vscode.TestItem) => {
    items.set(item.id, item);
    if (parent) parents.set(item, parent);
  };
  const collection: vscode.TestItemCollection = {
    add,
    delete: id => {
      items.delete(id);
    },
    get: id => items.get(id),
    replace: children => {
      items.clear();
      children.forEach(add);
    },
    forEach: callback => items.forEach(item => callback(item, collection)),
    get size() {
      return items.size;
    },
    [Symbol.iterator]: () => items.entries()
  };
  return collection;
};

export const richTestItem = (id: string, label = id, uri?: URI): vscode.TestItem => {
  const items = new Map<string, vscode.TestItem>();
  const item: vscode.TestItem = {
    id,
    label,
    uri,
    tags: [],
    canResolveChildren: false,
    busy: false,
    range: undefined,
    error: undefined,
    get parent() {
      return parents.get(item);
    },
    get children() {
      return children;
    }
  };
  const children = testItemCollection(items, item);
  return item;
};

export const makeTestController = () => {
  const topItems = new Map<string, vscode.TestItem>();
  const invalidateTestResults = vi.fn();
  const createTestRun = vi.fn<vscode.TestController['createTestRun']>();
  const controller = {
    items: testItemCollection(topItems),
    createTestItem: richTestItem,
    createTestRun,
    invalidateTestResults
  } as unknown as vscode.TestController;
  return { controller, topItems, invalidateTestResults, createTestRun };
};
