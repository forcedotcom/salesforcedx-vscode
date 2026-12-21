/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import {
  ApexOrgAggregateCoverageElement,
  type OrgAggregateCoverageAction,
  type OrgAggregateCoverageSnapshot,
  type OrgAggregateCoverageStatus
} from './orgAggregateCoverageElement.js';

declare function acquireVsCodeApi(): { postMessage: (message: OrgAggregateCoverageAction) => void };

const panel = document.querySelector('apex-org-aggregate-coverage');
if (panel instanceof ApexOrgAggregateCoverageElement) {
  const host = acquireVsCodeApi();
  panel.send = action => host.postMessage(action);
  window.addEventListener(
    'message',
    ({
      data
    }: MessageEvent<
      OrgAggregateCoverageSnapshot | OrgAggregateCoverageStatus | { readonly type: 'sourceSettled' }
    >) => {
      if (data?.type === 'coverage') panel.showCoverage(data);
      if (data?.type === 'loading' || data?.type === 'error') panel.showStatus(data);
      if (data?.type === 'sourceSettled') panel.settleSource();
    }
  );
  host.postMessage({ type: 'ready' });
}
