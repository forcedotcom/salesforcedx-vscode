/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ApexCoverageTreemapElement, type CoverageTreemapEvent } from './coverageTreemapElement.js';

declare function acquireVsCodeApi(): {
  postMessage: (message: { readonly type: 'ready' } | { readonly type: 'open'; readonly action: number }) => void;
};

const treemap = document.querySelector('apex-coverage-treemap');
if (treemap instanceof ApexCoverageTreemapElement) {
  const host = acquireVsCodeApi();
  treemap.send = action => host.postMessage({ type: 'open', action });
  window.addEventListener('message', ({ data }: MessageEvent<CoverageTreemapEvent>) => {
    if (data?.type === 'treemap') treemap.showTreemap(data);
    if (data?.type === 'clearTreemap') treemap.clearTreemap();
  });
  host.postMessage({ type: 'ready' });
}
