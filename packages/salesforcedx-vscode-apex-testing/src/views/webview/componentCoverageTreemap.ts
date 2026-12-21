/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ComponentCoverageRow, ResultsLabels } from './resultsTypes.js';
import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';
import { html, nothing, svg } from 'lit';
import { repeat } from 'lit/directives/repeat.js';

const label = (row: ComponentCoverageRow, labels: ResultsLabels) =>
  `${row.name} · ${row.percentage}% · ${row.lines} ${labels.lines} · ${row.type === 'ApexClass' ? labels.apexClass : labels.apexTrigger}`;

type TreemapNode = { readonly children?: readonly TreemapNode[] } | ComponentCoverageRow;
type TreemapTile = {
  readonly row: ComponentCoverageRow;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
};

const minimumTileWeight = 1;
const treemapWidth = 100;
const treemapHeight = 80;
const isComponent = (node: TreemapNode): node is ComponentCoverageRow => 'name' in node;
const tileId = (action: number) => `component-treemap-tile-${action}`;
const tileWidth = ({ x0, x1 }: TreemapTile) => x1 - x0;
const tileHeight = ({ y0, y1 }: TreemapTile) => y1 - y0;
const canShowDetails = (tile: TreemapTile) => tileWidth(tile) >= 20 && tileHeight(tile) >= 14;
const canShowCompactLabel = (tile: TreemapTile) => tileWidth(tile) >= 7 && tileHeight(tile) >= 8;
const compactName = (name: string, width: number) => {
  const availableCharacters = Math.floor((width - 3) / 1.1);
  return name.length <= availableCharacters ? name : `${name.slice(0, Math.max(1, availableCharacters - 1))}…`;
};

const coverageSeverity = (percentage: number, coverageThreshold: number) => {
  const severity = Math.max(0, Math.min(1, (coverageThreshold - percentage) / Math.max(1, coverageThreshold)));
  return severity;
};

const coverageColor = (percentage: number, coverageThreshold: number) => {
  const severity = coverageSeverity(percentage, coverageThreshold);
  const start = { red: 61, green: 122, blue: 71 };
  const end = { red: 199, green: 46, blue: 46 };
  const channel = (from: number, to: number) =>
    Math.round(from + (to - from) * severity)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(start.red, end.red)}${channel(start.green, end.green)}${channel(start.blue, end.blue)}`;
};

const layout = (rows: readonly ComponentCoverageRow[]): TreemapTile[] => {
  const root = hierarchy<TreemapNode>({ children: rows }, node => ('children' in node ? node.children : undefined))
    .sum(node => (isComponent(node) ? Math.max(minimumTileWeight, node.uncoveredLines) : 0))
    .sort((left, right) => (right.value ?? 0) - (left.value ?? 0));
  return treemap<TreemapNode>()
    .tile(treemapSquarify)
    .size([treemapWidth, treemapHeight])
    .paddingInner(0.25)(root)
    .leaves()
    .flatMap(node =>
      isComponent(node.data) ? [{ row: node.data, x0: node.x0, y0: node.y0, x1: node.x1, y1: node.y1 }] : []
    );
};

/** Treemap where area represents executable lines and color represents saved aggregate coverage. */
export const componentCoverageTreemap = (
  rows: readonly ComponentCoverageRow[],
  labels: ResultsLabels,
  coverageThreshold: number
) => html`
  <section class="component-treemap" aria-labelledby="component-treemap-title">
    <div class="component-treemap-heading">
      <h2 id="component-treemap-title">${labels.coverageTreemap}</h2>
      <span>${labels.coverageTreemapHelp}</span>
    </div>
    <svg
      class="component-treemap-graphic"
      viewBox=${`0 0 ${treemapWidth} ${treemapHeight}`}
      role="img"
      aria-label=${labels.coverageTreemap}
    >
      ${repeat(
        layout(rows),
        leaf => leaf.row.action,
        leaf => {
          const id = tileId(leaf.row.action);
          const width = tileWidth(leaf);
          const height = tileHeight(leaf);
          return svg`
            <g
              class="component-treemap-tile"
              data-action=${leaf.row.action}
              transform=${`translate(${leaf.x0} ${leaf.y0})`}
              role="button"
              tabindex="0"
              aria-label=${label(leaf.row, labels)}
            >
              <title>${label(leaf.row, labels)}</title>
               <rect width=${width} height=${height} fill=${coverageColor(leaf.row.percentage, coverageThreshold)}></rect>
              <clipPath id=${id}><rect width=${width} height=${height}></rect></clipPath>
              <g clip-path=${`url(#${id})`}>
                ${
                  canShowDetails(leaf)
                    ? svg`
                  <text class="component-treemap-name" x="1.5" y="4.5">${compactName(leaf.row.name, width)}</text>
                  <text class="component-treemap-percentage" x="1.5" y="9">${leaf.row.percentage}%</text>
                  <text class="component-treemap-lines" x="1.5" y="12.5">${leaf.row.lines} ${labels.lines}</text>
                  `
                    : canShowCompactLabel(leaf)
                      ? svg`
                        <text class="component-treemap-compact-name" x=${width / 2} y=${height / 2 - 1.75}>${compactName(leaf.row.name, width)}</text>
                        <text class="component-treemap-compact-coverage" x=${width / 2} y=${height / 2 + 2}>${leaf.row.percentage}%</text>
                      `
                      : nothing
                }
              </g>
            </g>
          `;
        }
      )}
    </svg>
  </section>
`;
