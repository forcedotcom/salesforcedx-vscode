/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { WebviewView } from 'vscode';

const results: { view?: Pick<WebviewView, 'visible'> } = {};

export const isApexTestResultsVisible = (): boolean => results.view?.visible ?? false;

export const trackApexTestResultsVisibility = (view: Pick<WebviewView, 'visible'>) => {
  results.view = view;
  return () => {
    if (results.view === view) results.view = undefined;
  };
};
