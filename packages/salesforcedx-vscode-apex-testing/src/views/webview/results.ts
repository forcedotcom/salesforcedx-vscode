/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ResultsAction, ResultsEvent } from './resultsTypes.js';
import { ApexTestResultsElement, type ResultsViewState } from './apexTestResultsElement.js';

declare function acquireVsCodeApi(): {
  postMessage: (message: ResultsAction) => void;
  getState: () => ResultsViewState | undefined;
  setState: (state: ResultsViewState) => void;
};

const panel = document.querySelector('apex-test-results');
if (panel instanceof ApexTestResultsElement) {
  const host = acquireVsCodeApi();
  panel.send = message => host.postMessage(message);
  panel.restoredState = host.getState();
  panel.saveState = state => host.setState(state);
  window.addEventListener('message', ({ data }: MessageEvent<ResultsEvent>) => {
    if (data?.type === 'results') panel.showResults(data);
    if (data?.type === 'sourceSettled') panel.settleSource();
    if (data?.type === 'reportCopyResult') panel.settleReportCopy(data);
  });
  host.postMessage({ type: 'ready' });
}
