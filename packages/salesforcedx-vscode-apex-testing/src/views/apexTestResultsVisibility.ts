/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { isUndefined } from 'effect/Predicate';
import type { WebviewView } from 'vscode';

type TrackedPanel = { view: Pick<WebviewView, 'visible'>; displayedKey: () => string | undefined };
const results: { panel?: TrackedPanel } = {};

export const isApexTestResultsVisible = (executionId?: string): boolean =>
  results.panel?.view.visible === true && (isUndefined(executionId) || results.panel.displayedKey() === executionId);

export const trackApexTestResultsVisibility = (
  view: TrackedPanel['view'],
  displayedKey: TrackedPanel['displayedKey']
) => {
  results.panel = { view, displayedKey };
  return () => {
    if (results.panel?.view === view) results.panel = undefined;
  };
};
