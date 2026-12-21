/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ResultsViewState } from '../../../src/views/webview/apexTestResultsElement';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { runInContext } from 'node:vm';

it('registers the coverage cells and threshold controls after tree shaking', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/results.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only', url: 'https://example.test' });
  try {
    Object.assign(dom.window, { acquireVsCodeApi: () => ({ postMessage: vi.fn() }) });
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    expect(dom.window.customElements.get('apex-test-coverage')).toBeDefined();
    expect(dom.window.customElements.get('apex-test-column-help')).toBeDefined();
  } finally {
    dom.window.close();
  }
});

it('shows component coverage with the tests that exercised each component', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/results.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only', url: 'https://example.test' });
  try {
    const { document } = dom.window;
    Object.defineProperty(dom.window.ElementInternals.prototype, 'setValidity', { value: vi.fn() });
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    const panel = document.createElement('apex-test-results') as HTMLElement & {
      send?: (message: unknown) => void;
      showResults?: (snapshot: unknown) => void;
    };
    document.body.append(panel);
    const postMessage = vi.fn();
    panel.send = postMessage;
    if (!('showResults' in panel) || typeof panel.showResults !== 'function') throw Error('Missing panel');
    panel.showResults({
      type: 'results',
      renderId: 1,
      runs: [{ key: 'latest' }],
      rows: [],
      hasComponents: true,
      components: [
        {
          name: 'OrderService',
          type: 'ApexClass',
          percentage: 67,
          lines: 42,
          uncoveredLines: 14,
          low: true,
          action: 0,
          tests: [
            { name: 'OrderServiceTest.createsOrder', outcome: 'Pass', action: 2 },
            { name: 'OrderServiceTest.updatesOrder', outcome: 'Pass', action: 5 }
          ]
        },
        {
          name: 'InvoiceService',
          type: 'ApexClass',
          percentage: 30,
          lines: 140,
          uncoveredLines: 98,
          low: true,
          action: 1,
          tests: [
            {
              name: 'InvoiceServiceTest.createsInvoice',
              outcome: 'Fail',
              action: 3,
              failure: 4,
              message: 'Expected invoice'
            }
          ]
        }
      ],
      strings: {
        coverage: 'Coverage',
        tests: 'Tests',
        components: 'Components',
        filter: 'Filter tests',
        filterComponents: 'Filter components',
        failedOnly: 'Failed only',
        failedTestsOnly: 'Failed tests only',
        belowThresholdOnly: 'Below threshold only',
        empty: 'Run tests',
        noMatches: 'No matching tests',
        noMatchingComponents: 'No matching components',
        type: 'Type',
        apexClass: 'Class',
        apexTrigger: 'Trigger',
        uncoveredLines: 'Uncovered lines',
        componentCoverageExplanation: 'Saved aggregate coverage',
        coverageTreemap: 'Coverage treemap',
        coverageTreemapHelp: 'Open source',
        noNamespace: 'No namespace',
        openCoverageTreemap: 'Open Coverage Treemap',
        lines: 'lines',
        outcomes: { Pass: 'Passed', Fail: 'Failed', CompileFail: 'Compile failed', Skip: 'Skipped' }
      }
    });
    if ('updateComplete' in panel) await panel.updateComplete;
    const componentsTab = Array.from(panel.querySelectorAll<HTMLButtonElement>('[role=tab]')).find(
      button => button.textContent?.trim() === 'Components'
    );
    componentsTab?.click();
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(panel.querySelector('.components-table')?.textContent).toContain('OrderService');
    expect(panel.querySelector('.component-treemap-tile')).toBeNull();
    expect(panel.querySelector<HTMLButtonElement>('.result-filters .open-treemap')?.getAttribute('aria-label')).toBe(
      'Open Coverage Treemap'
    );
    const testsToggle = Array.from(panel.querySelectorAll<HTMLButtonElement>('.component-tests-toggle')).find(
      button => button.closest('tr')?.querySelector('.test-source')?.getAttribute('data-action') === '0'
    );
    testsToggle?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, composed: true }));
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(
      Array.from(panel.querySelectorAll<HTMLButtonElement>('.component-tests-toggle'))
        .find(button => button.closest('tr')?.textContent?.includes('OrderService'))
        ?.textContent?.replaceAll(/\s+/g, ' ')
        .trim()
    ).toBe('2 Tests');
    expect(
      Array.from(panel.querySelectorAll<HTMLButtonElement>('.component-tests-toggle'))
        .find(button => button.closest('tr')?.textContent?.includes('InvoiceService'))
        ?.textContent?.replaceAll(/\s+/g, ' ')
        .trim()
    ).toBe('1 Tests · 1 Failed');
    expect(panel.querySelector('.component-tests')?.textContent ?? '').toContain('OrderServiceTest.createsOrder');
    expect(panel.querySelector('.component-tests .test-source')?.getAttribute('data-action')).toBe('2');
    expect(panel.querySelector('.component-tests .result[data-outcome=Pass]')).not.toBeNull();
    expect(panel.querySelector('.component-tests-spacer')?.getAttribute('colspan')).toBe('3');
    expect(panel.querySelector('.component-tests-spacer + td')?.getAttribute('colspan')).toBe('2');
    expect(panel.querySelectorAll('.component-tests td')).toHaveLength(4);
    const testSort = panel.querySelector<HTMLButtonElement>('th:nth-child(5) .sort');
    testSort?.click();
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(
      panel.querySelector('.components-table tbody > tr:not(.component-tests-row) .test-source')?.textContent
    ).toBe('InvoiceService');
    testSort?.click();
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(
      panel.querySelector('.components-table tbody > tr:not(.component-tests-row) .test-source')?.textContent
    ).toBe('OrderService');
    const failedTestsOnly = Array.from(panel.querySelectorAll<HTMLInputElement>('input[type=checkbox]')).find(input =>
      input.parentElement?.textContent?.includes('Failed tests only')
    );
    failedTestsOnly?.click();
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(panel.querySelectorAll('.components-table tbody > tr:not(.component-tests-row)')).toHaveLength(1);
    expect(panel.querySelector('.components-table')?.textContent).toContain('InvoiceService');
    expect(postMessage).toHaveBeenLastCalledWith({ type: 'filterTreemap', actions: [1] });
    panel.querySelector<HTMLButtonElement>('.open-treemap')?.click();
    expect(postMessage).toHaveBeenLastCalledWith({ type: 'openTreemap', actions: [1] });
  } finally {
    dom.window.close();
  }
});

it('does not offer a Components tab when the selected result has no collected coverage', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/results.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only', url: 'https://example.test' });
  try {
    Object.defineProperty(dom.window.ElementInternals.prototype, 'setValidity', { value: vi.fn() });
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    const panel = dom.window.document.createElement('apex-test-results');
    dom.window.document.body.append(panel);
    if (!('showResults' in panel) || typeof panel.showResults !== 'function') throw Error('Missing panel');
    panel.showResults({
      type: 'results',
      renderId: 1,
      runs: [{ key: 'latest' }],
      rows: [],
      components: [],
      strings: { coverage: 'Coverage', tests: 'Tests', components: 'Components' }
    });
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(panel.querySelector('[role=tablist]')?.hasAttribute('hidden')).toBe(true);
  } finally {
    dom.window.close();
  }
});

it('shows aggregate coverage with component filters but no test associations', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/orgAggregateCoverage.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only', url: 'https://example.test' });
  try {
    Object.defineProperty(dom.window.ElementInternals.prototype, 'setValidity', { value: vi.fn() });
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    const panel = dom.window.document.createElement('apex-org-aggregate-coverage') as HTMLElement & {
      send?: (message: unknown) => void;
      showCoverage?: (snapshot: unknown) => void;
    };
    dom.window.document.body.append(panel);
    const postMessage = vi.fn();
    panel.send = postMessage;
    if (!('showCoverage' in panel) || typeof panel.showCoverage !== 'function')
      throw Error('Missing aggregate coverage panel');
    panel.showCoverage({
      type: 'coverage',
      coverageThreshold: 75,
      components: [
        {
          name: 'InvoiceService',
          type: 'ApexClass',
          percentage: 60,
          lines: 10,
          uncoveredLines: 4,
          low: true,
          action: 0
        },
        {
          name: 'OrderService',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 1
        }
      ],
      gaps: {},
      strings: {
        empty: 'No aggregate coverage',
        components: 'Components',
        tests: 'Tests',
        type: 'Type',
        coverage: 'Coverage',
        uncoveredLines: 'Uncovered lines',
        filterComponents: 'Filter components',
        filterHelp: 'About filtering',
        belowThresholdOnly: 'Below threshold only',
        noMatchingComponents: 'No matching components',
        componentCoverageExplanation: 'Coverage stored in the org',
        openCoverageTreemap: 'Open Coverage Treemap',
        apexClass: 'Class',
        apexTrigger: 'Trigger'
      }
    });
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(panel.querySelector('.components-table')?.textContent).toContain('InvoiceService');
    expect(panel.querySelector('.components-table thead')?.textContent).not.toContain('Tests');
    expect(panel.querySelector('input[type=search]')?.getAttribute('aria-label')).toBe('Filter components');
    expect(panel.querySelector('label')?.textContent).toContain('Below threshold only');
    expect(panel.textContent).not.toContain('Failed tests only');
    panel.querySelector<HTMLInputElement>('input[type=checkbox]')?.click();
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(panel.querySelectorAll('.components-table tbody > tr')).toHaveLength(1);
    expect(postMessage).toHaveBeenLastCalledWith({ type: 'filterTreemap', actions: [0] });
    panel.querySelector<HTMLButtonElement>('.open-treemap')?.click();
    expect(postMessage).toHaveBeenLastCalledWith({ type: 'openTreemap', actions: [0] });
  } finally {
    dom.window.close();
  }
});

it('shows aggregate coverage retrieval progress before data arrives', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/orgAggregateCoverage.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only', url: 'https://example.test' });
  try {
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    const panel = dom.window.document.createElement('apex-org-aggregate-coverage');
    dom.window.document.body.append(panel);
    if (!('showStatus' in panel) || typeof panel.showStatus !== 'function')
      throw Error('Missing aggregate coverage panel');
    panel.showStatus({ type: 'loading', message: 'Getting org-wide aggregate code coverage…' });
    if ('updateComplete' in panel) await panel.updateComplete;
    expect(panel.querySelector('[role=status]')?.textContent).toContain('Getting org-wide aggregate code coverage…');
    expect(panel.querySelector('.live-run-spinner')).not.toBeNull();
    expect(panel.querySelector('.components-table')).toBeNull();
  } finally {
    dom.window.close();
  }
});

it('renders every similarly sized component as an SVG treemap tile', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/treemap.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only', url: 'https://example.test' });
  try {
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    const treemap = dom.window.document.createElement('apex-coverage-treemap');
    dom.window.document.body.append(treemap);
    if (!('showTreemap' in treemap) || typeof treemap.showTreemap !== 'function') throw Error('Missing treemap');
    treemap.showTreemap({
      type: 'treemap',
      coverageThreshold: 75,
      components: [
        {
          name: 'Class0003Class0003',
          namespace: 'demo',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 0,
          tests: []
        },
        {
          name: 'Class0002',
          namespace: 'demo',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 1,
          tests: []
        },
        {
          name: 'Class0001',
          namespace: 'acme',
          type: 'ApexClass',
          percentage: 60,
          lines: 10,
          uncoveredLines: 4,
          low: true,
          action: 2,
          tests: []
        },
        {
          name: 'Class3999',
          type: 'ApexClass',
          percentage: 17,
          lines: 12,
          uncoveredLines: 10,
          low: true,
          action: 3,
          tests: []
        },
        {
          name: 'Class0004',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 4,
          tests: []
        },
        {
          name: 'Class0005',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 5,
          tests: []
        },
        {
          name: 'Class0006',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 6,
          tests: []
        },
        {
          name: 'Class0007',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 7,
          tests: []
        },
        {
          name: 'Class0008',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 8,
          tests: []
        },
        {
          name: 'Class0009',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 9,
          tests: []
        },
        {
          name: 'Class0010',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 10,
          tests: []
        },
        {
          name: 'Class0011',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 11,
          tests: []
        },
        {
          name: 'Class0012',
          type: 'ApexClass',
          percentage: 90,
          lines: 10,
          uncoveredLines: 1,
          low: false,
          action: 12,
          tests: []
        },
        {
          name: 'Class0000',
          type: 'ApexClass',
          percentage: 30,
          lines: 10,
          uncoveredLines: 7,
          low: true,
          action: 13,
          tests: []
        }
      ],
      strings: {
        coverageTreemap: 'Coverage treemap',
        coverageTreemapHelp: 'Area represents executable lines',
        noNamespace: 'No namespace',
        lines: 'lines',
        apexClass: 'Class',
        apexTrigger: 'Trigger'
      }
    });
    if ('updateComplete' in treemap) await treemap.updateComplete;
    const tiles = Array.from(treemap.querySelectorAll<SVGGElement>('g.component-treemap-tile'));
    expect(tiles).toHaveLength(14);
    expect(Array.from(treemap.querySelectorAll('.component-treemap-namespace text'), text => text.textContent)).toEqual(
      expect.arrayContaining(['No namespace', 'acme', 'demo'])
    );
    expect(tiles.every(tile => tile.namespaceURI === 'http://www.w3.org/2000/svg')).toBe(true);
    expect(treemap.querySelectorAll('g.component-treemap-tile > rect')).toHaveLength(14);
    expect(treemap.querySelectorAll('g.component-treemap-tile clipPath')).toHaveLength(14);
    expect(
      tiles
        .find(tile => tile.dataset.action === '0')
        ?.querySelector('rect')
        ?.getAttribute('fill')
    ).toBe('#3d7a47');
    expect(
      tiles
        .find(tile => tile.dataset.action === '3')
        ?.querySelector('rect')
        ?.getAttribute('fill')
    ).toBe('#cb4a24');
    expect(
      tiles
        .find(tile => tile.dataset.action === '2')
        ?.querySelector('rect')
        ?.getAttribute('fill')
    ).toBe('#d49009');
    expect(treemap.querySelectorAll('text[textLength]')).toHaveLength(0);
    expect(treemap.querySelectorAll('.component-treemap-compact-name')).not.toHaveLength(0);
    expect(treemap.querySelector('.component-treemap-name')?.textContent).not.toContain('Class0003Class0003');
    expect(new Set(tiles.map(tile => tile.getAttribute('transform'))).size).toBeGreaterThan(1);
  } finally {
    dom.window.close();
  }
});

it('renders the first treemap batch for a large component set', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/treemap.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only', url: 'https://example.test' });
  try {
    const frames: FrameRequestCallback[] = [];
    dom.window.requestAnimationFrame = callback => {
      frames.push(callback);
      return frames.length;
    };
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    const treemap = dom.window.document.createElement('apex-coverage-treemap');
    dom.window.document.body.append(treemap);
    if (!('showTreemap' in treemap) || typeof treemap.showTreemap !== 'function') throw Error('Missing treemap');
    treemap.showTreemap({
      type: 'treemap',
      coverageThreshold: 75,
      components: Array.from({ length: 4000 }, (_, action) => ({
        name: `Class${String(action).padStart(4, '0')}`,
        type: 'ApexClass' as const,
        percentage: 60,
        lines: 10,
        uncoveredLines: 4,
        low: true,
        action
      })),
      strings: {
        coverageTreemap: 'Coverage treemap',
        coverageTreemapHelp: 'Area represents executable lines',
        noNamespace: 'No namespace',
        lines: 'lines',
        apexClass: 'Class',
        apexTrigger: 'Trigger'
      }
    });
    if ('updateComplete' in treemap) await treemap.updateComplete;
    expect(treemap.querySelector('h2')?.textContent).toBe('Coverage treemap');
    expect(treemap.querySelectorAll('g.component-treemap-tile')).toHaveLength(200);
    expect(treemap.querySelector('main')?.getAttribute('aria-busy')).toBe('');
    frames.shift()?.(0);
    if ('updateComplete' in treemap) await treemap.updateComplete;
    expect(treemap.querySelectorAll('g.component-treemap-tile')).toHaveLength(400);
  } finally {
    dom.window.close();
  }
});

it('filters, sorts and preserves coverage choices across changes in the visible rows', async () => {
  const { outputFiles } = await build({
    entryPoints: ['./out/src/views/webview/results.js'],
    bundle: true,
    write: false
  });
  const dom = new JSDOM('', { runScripts: 'outside-only' });
  try {
    const { document, Event } = dom.window;
    // The VS Code run picker relies on browser layout and form APIs missing in JSDOM.
    Object.defineProperty(dom.window, 'ResizeObserver', {
      value: class {
        public observe = vi.fn();
        public unobserve = vi.fn();
        public disconnect = vi.fn();
      }
    });
    Object.defineProperty(dom.window.HTMLElement.prototype, 'innerText', {
      get(this: HTMLElement) {
        return this.textContent;
      }
    });
    Object.defineProperty(dom.window.ElementInternals.prototype, 'setValidity', { value: vi.fn() });
    Object.defineProperty(dom.window.ElementInternals.prototype, 'setFormValue', { value: vi.fn() });
    runInContext(outputFiles[0].text, dom.getInternalVMContext());
    const panel = document.createElement('apex-test-results');
    document.body.append(panel);
    const rows = Array.from({ length: 16 }, (_, action) => ({
      name: action === 0 ? 'Zeta' : `Alpha${action}`,
      action,
      failed: action === 0,
      outcome: action === 0 ? 'CompileFail' : 'Pass',
      message: action === 0 ? 'Unexpected token' : '',
      lowCoverageCount: action % 3,
      coverageSummary: '4 components',
      runtimeMs: action * 100,
      coverage: Array.from({ length: 4 }, (_entry, index) => ({
        name: `Component${action}_${index}`,
        low: index >= 4 - (action % 3),
        percentage: index < 4 - (action % 3) ? 90 : action % 3 === 1 ? 10 : 70,
        action: 100 + action * 4 + index
      }))
    }));
    const updated = async (target = panel) => {
      if ('updateComplete' in target) await target.updateComplete;
      await Promise.all(
        Array.from(target.querySelectorAll('apex-test-coverage'), cell =>
          'updateComplete' in cell ? cell.updateComplete : undefined
        )
      );
    };
    const render = async (count: number) => {
      if (!('showResults' in panel) || typeof panel.showResults !== 'function') throw Error('Missing panel');
      panel.showResults({
        renderId: count,
        runs: [{ key: String(count) }],
        rows: rows.slice(0, count),
        strings: {
          outcomes: { Pass: 'Pass', CompileFail: 'Compile fail' },
          noMatches: 'No matches',
          expandAll: 'Expand all',
          collapseAll: 'Collapse all'
        }
      });
      await updated();
      expect(panel.querySelectorAll('tbody tr')).toHaveLength(count);
    };
    const click = async (selector: string) => {
      const button = panel.querySelector<HTMLElement>(selector);
      if (!button) throw Error(selector);
      button.click();
      await updated();
    };
    const search = async (text: string) => {
      const input = panel.querySelector<HTMLInputElement>('input[type=search]');
      if (!input) throw Error('Missing filter');
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await updated();
    };
    const sources = () => panel.querySelectorAll('.coverage-source').length;
    const first = () => panel.querySelector('.test-source')?.textContent?.trim();
    const bulkCoverageLabel = () => panel.querySelector('.bulk-coverage')?.getAttribute('aria-label');
    await render(15);
    expect(sources()).toBe(60);
    expect(bulkCoverageLabel()).toBe('Collapse all');
    await click('.bulk-coverage');
    expect(sources()).toBe(0);
    expect(bulkCoverageLabel()).toBe('Expand all');
    await click('.bulk-coverage');
    expect(sources()).toBe(60);
    await click('.coverage-toggle');
    expect(sources()).toBe(56);
    expect(bulkCoverageLabel()).toBe('Expand all');
    await click('.coverage-toggle');
    expect(sources()).toBe(60);
    expect(bulkCoverageLabel()).toBe('Collapse all');
    await render(16);
    expect(sources()).toBe(0);
    expect(bulkCoverageLabel()).toBe('Expand all');
    await search('component0_3');
    expect(first()).toBe('Zeta');
    expect(sources()).toBe(0);
    await click('.coverage-toggle');
    await search('ALPHA');
    expect(sources()).toBe(0);
    await search('unexpected TOKEN');
    expect(sources()).toBe(4);
    await search('');
    const coverageSort = 'th:nth-child(3) .sort';
    await click(coverageSort);
    expect(panel.querySelector('th[aria-sort="descending"] .sort')).toBe(panel.querySelector(coverageSort));
    expect(first()).toBe('Alpha2');
    expect(sources()).toBe(4);
    await search('alpha');
    expect(first()).toBe('Alpha2');
    await click(coverageSort);
    expect(panel.querySelector('th[aria-sort="ascending"] .sort')).toBe(panel.querySelector(coverageSort));
    expect(first()).toBe('Alpha3');
    await search('');
    expect(first()).toBe('Zeta');
    await click('th:first-child .sort');
    expect(first()).toBe('Alpha1');
    await click('th:first-child .sort');
    expect(first()).toBe('Zeta');
    await click('th:nth-child(2) .sort');
    await click('th:nth-child(2) .sort');
    expect(first()).toBe('Alpha1');
    const runtimeSort = 'th.runtime .sort';
    await click(runtimeSort);
    expect(panel.querySelector('th[aria-sort="ascending"] .sort')).toBe(panel.querySelector(runtimeSort));
    expect(first()).toBe('Zeta');
    await click(runtimeSort);
    expect(panel.querySelector('th[aria-sort="descending"] .sort')).toBe(panel.querySelector(runtimeSort));
    expect(first()).toBe('Alpha15');
    await click('.bulk-coverage');
    expect(sources()).toBe(64);
    await click('.bulk-coverage');
    expect(sources()).toBe(0);
    await click('input[type=checkbox]');
    expect(panel.querySelectorAll('tbody tr')).toHaveLength(1);
    await search('alpha');
    expect(panel.querySelector('main')?.textContent).toContain('No matches');

    if (!('showResults' in panel) || typeof panel.showResults !== 'function') throw Error('Missing panel');
    const live = { label: 'Running tests…', monitoring: true, showProgress: true };
    const snapshot = {
      renderId: 17,
      runs: [{ key: 'live-1' }],
      live,
      rows: [
        { ...rows[0], coverage: [] },
        { ...rows[1], outcome: 'Pending', coverage: [] }
      ],
      strings: {
        outcomes: { Pass: 'Passed', CompileFail: 'Compile fail' },
        pending: 'Awaiting result',
        viewReport: 'View Report'
      }
    };
    const send = vi.fn();
    Object.assign(panel, { send });
    panel.showResults({
      ...snapshot,
      orgId: 'org',
      selectedRun: 'failed',
      runs: [{ key: 'live-1' }, { key: 'failed' }],
      activeRun: { key: 'live-1', label: 'Running tests…' },
      live: { label: 'Submission failed', monitoring: false, showProgress: false },
      strings: { ...snapshot.strings, viewCurrentRun: 'View current run' },
      rows: []
    });
    await updated();
    expect(panel.querySelector('.live-run-status')?.textContent).toContain('Submission failed');
    expect(panel.querySelector('.live-run-link .live-run-spinner')).not.toBeNull();
    await click('.live-run-link');
    expect(send).toHaveBeenCalledWith({ type: 'selectRun', orgId: 'org', runKey: '' });

    let savedState: ResultsViewState | undefined;
    Object.assign(panel, {
      saveState: (state: ResultsViewState) => {
        savedState = state;
      }
    });
    panel.showResults(snapshot);
    await updated();
    expect(panel.querySelector('progress')?.hasAttribute('value')).toBe(false);
    expect(panel.querySelector('.live-run-spinner')).not.toBeNull();
    expect(panel.querySelector('[data-outcome=Pending]')?.textContent).toContain('Awaiting result');
    await click('tr:has([data-outcome=Pending]) .test-source');
    expect(send).toHaveBeenCalledWith({ type: 'open', renderId: 17, action: 1 });
    expect(panel.querySelector('[data-outcome=CompileFail]')?.textContent).toContain('Compile fail');
    await search('alpha');
    panel.showResults({ ...snapshot, live: { ...live, completed: 1, total: 2 } });
    await updated();
    expect(panel.querySelector('progress')?.value).toBe(1);
    expect(panel.querySelector('progress')?.max).toBe(2);
    panel.showResults({ ...snapshot, renderId: 18, live: undefined, rows: rows.slice(0, 2), hasReport: true });
    await updated();
    expect(panel.querySelector('progress')).toBeNull();
    expect(panel.querySelector('.live-run-spinner')).toBeNull();
    expect(panel.querySelector<HTMLInputElement>('input[type=search]')?.value).toBe('alpha');
    expect(panel.querySelector('tbody tr')?.textContent).toContain('Alpha1');
    expect(panel.querySelector('.report-actions')?.hasAttribute('hidden')).toBe(false);

    const reopened = document.createElement('apex-test-results');
    Object.assign(reopened, { restoredState: savedState });
    document.body.replaceChildren(reopened);
    if (!('showResults' in reopened) || typeof reopened.showResults !== 'function') throw Error('Missing panel');
    reopened.showResults({ ...snapshot, renderId: 18, live: undefined, rows: rows.slice(0, 2), hasReport: true });
    await updated(reopened);
    expect(reopened.querySelector<HTMLInputElement>('input[type=search]')?.value).toBe('alpha');
  } finally {
    dom.window.close();
  }
});
