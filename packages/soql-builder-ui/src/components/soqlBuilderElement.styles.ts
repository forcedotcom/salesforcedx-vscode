/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { css } from 'lit';

export const soqlBuilderElementStyles = css`
  :host {
    display: block;
    max-width: 960px;
  }

  * {
    box-sizing: border-box;
  }

  .content {
    display: grid;
    gap: 24px;
  }

  .form {
    display: grid;
    gap: 16px;
  }

  soql-builder-fields .subquery-actions,
  soql-builder-fields .subquery-removal-confirmation {
    align-items: end;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  soql-builder-fields .subquery-actions soql-search-select {
    flex: 1 1 36rem;
    min-width: 0;
  }

  soql-builder-fields .subquery-removal-confirmation {
    align-items: center;
  }

  .form-container {
    min-width: 0;
  }

  .scope-navigator {
    margin-bottom: 24px;
  }

  .scope-navigation-help {
    color: var(--vscode-descriptionForeground, inherit);
    margin: 4px 0 0;
  }

  .scope-navigator pre {
    cursor: text;
  }

  soql-structured-query {
    display: block;
    font-family: var(--vscode-editor-font-family, monospace);
  }

  soql-structured-query .structured-query,
  soql-structured-query .structured-query-node,
  soql-structured-query .structured-query-children,
  soql-structured-query .structured-query-subqueries {
    box-sizing: border-box;
    display: grid;
    gap: 4px;
    inline-size: 100%;
    justify-items: stretch;
    min-inline-size: 0;
  }

  soql-structured-query .structured-query-children {
    padding-inline-start: 1.5rem;
  }

  soql-structured-query .structured-query-node {
    justify-items: start;
  }

  soql-structured-query .structured-query-depth-0 {
    --structured-query-depth-color: var(--vscode-charts-blue, #3794ff);
  }

  soql-structured-query .structured-query-depth-1 {
    --structured-query-depth-color: var(--vscode-charts-green, #89d185);
  }

  soql-structured-query .structured-query-depth-2 {
    --structured-query-depth-color: var(--vscode-charts-purple, #b180d7);
  }

  soql-structured-query .structured-query-depth-3 {
    --structured-query-depth-color: var(--vscode-charts-yellow, #cca700);
  }

  soql-structured-query .structured-query-depth-4 {
    --structured-query-depth-color: var(--vscode-charts-orange, #d18616);
  }

  soql-structured-query .structured-query-select-items {
    align-items: center;
    display: inline-flex;
    flex: 0 1 auto;
    flex-wrap: wrap;
    gap: 4px 8px;
    min-width: 0;
  }

  soql-structured-query .structured-query-select-header {
    align-items: center;
    display: flex;
    gap: 0.5ch;
    max-width: 100%;
    position: relative;
  }

  soql-structured-query .structured-query-select-actions {
    align-self: center;
    display: inline-flex;
    flex: 0 0 auto;
    position: relative;
  }

  soql-structured-query .structured-query-order-append-action,
  soql-structured-query .structured-query-where-append-action {
    align-self: center;
    display: inline-flex;
    flex: 0 0 auto;
    position: relative;
  }

  soql-structured-query .structured-query-subqueries {
    gap: 0.75rem;
    padding-inline-start: 1.5rem;
  }

  soql-structured-query .structured-query-select-separator {
    margin-inline-end: -4px;
  }

  soql-structured-query .structured-query-select-header soql-search-multi-select {
    flex: 0 1 18rem;
    min-width: 10rem;
  }

  soql-structured-query .structured-query-clause-row soql-search-select {
    flex: 0 0 28rem;
    max-width: min(36rem, 100%);
    min-width: 18rem;
  }

  soql-structured-query .structured-query-empty-from-row soql-search-select {
    flex: 0 1 28rem;
  }

  soql-structured-query .structured-query-foreground {
    background: var(--vscode-editorHoverWidget-background, #252526);
    border: 1px solid var(--vscode-editorHoverWidget-border, var(--vscode-focusBorder, #007fd4));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
    max-width: min(42rem, calc(100vw - 3rem));
    padding: 8px;
    position: absolute;
    z-index: 2;
  }

  soql-structured-query .structured-query-select-foreground {
    inset-inline-start: 0;
    inset-block-start: calc(100% + 4px);
  }

  soql-structured-query .structured-query-clause-row,
  soql-structured-query .structured-query-limit-container,
  soql-structured-query .structured-query-order-controls,
  soql-structured-query .structured-query-clause-actions {
    position: relative;
  }

  soql-structured-query .structured-query-from-foreground,
  soql-structured-query .structured-query-limit-foreground,
  soql-structured-query .structured-query-order-foreground,
  soql-structured-query .structured-query-where-foreground {
    inset-inline-start: 0;
    inset-block-start: calc(100% + 4px);
  }

  soql-structured-query .structured-query-where-composition-foreground {
    inset-inline-start: 0;
    inset-block-start: calc(100% + 4px);
  }

  soql-structured-query .structured-query-limit-container {
    position: relative;
  }

  soql-structured-query .structured-query-line {
    align-items: center;
    display: inline-flex;
    gap: 0.5ch;
    line-height: 1.35;
  }

  soql-structured-query .structured-query-limit vscode-textfield {
    inline-size: 5rem;
  }

  soql-structured-query .structured-query-clause-row,
  soql-structured-query .structured-query-select-header,
  soql-structured-query .structured-query-order-by-group,
  soql-structured-query .structured-query-where-group,
  soql-structured-query .structured-query-shadow-actions {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    min-block-size: 2.25rem;
    min-inline-size: 0;
  }

  soql-structured-query .structured-query-shadow-actions {
    gap: 6px;
  }

  soql-structured-query .structured-query-order-by-group {
    gap: 0.5ch;
    max-width: 100%;
    position: relative;
  }

  soql-structured-query .structured-query-order-by-expressions {
    align-items: center;
    display: flex;
    flex: 0 1 auto;
    flex-wrap: wrap;
    gap: 0.5ch;
    min-width: 0;
  }

  soql-structured-query .structured-query-where-composition,
  soql-structured-query .structured-query-where-source {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5ch;
  }

  soql-structured-query .structured-query-where-group {
    gap: 0.5ch;
    position: relative;
  }

  soql-structured-query .structured-query-where-source {
    align-items: center;
    gap: 0.5ch;
    min-width: 0;
    flex: 0 1 auto;
  }

  soql-structured-query .structured-query-clause-actions {
    align-items: center;
    align-self: center;
    display: inline-flex;
    flex: 0 0 auto;
    gap: 4px;
    white-space: nowrap;
  }

  soql-structured-query .structured-query-collapsed-clause {
    gap: 0.5ch;
  }

  soql-structured-query .structured-query-collapsed-summary {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .structured-query-where {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .structured-query-where-group,
  soql-structured-query .structured-query-where-source,
  soql-structured-query .structured-query-where-token,
  soql-structured-query .structured-query-where-operator,
  soql-structured-query .structured-query-parenthesis {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .structured-query-from {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .structured-query-limit {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .structured-query-order-by-group,
  soql-structured-query .structured-query-order-by-expressions,
  soql-structured-query .structured-query-order-controls,
  soql-structured-query button.structured-query-order-by {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .structured-query-clause-label,
  soql-structured-query .structured-query-order-by-prefix {
    flex: 0 0 auto;
  }

  soql-structured-query .structured-query-clause-content {
    flex: 0 1 auto;
    line-height: 1.35;
    min-inline-size: 0;
  }

  soql-structured-query .structured-query-where-clause {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .structured-query-where-expression {
    display: contents;
  }

  soql-structured-query .structured-query-where-leaf {
    align-items: center;
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    position: relative;
  }

  soql-structured-query .structured-query-where-composition {
    flex-basis: 100%;
    margin-block-start: 0.25rem;
  }

  soql-structured-query .structured-query-where-composition label {
    align-items: center;
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  soql-structured-query .structured-query-where-composition vscode-textfield {
    flex: 1 1 16rem;
    min-width: 12rem;
  }

  soql-structured-query .structured-query-where-token {
    background: transparent;
    border: 0;
    color: inherit;
    cursor: pointer;
    display: inline-flex;
    font: inherit;
    gap: 4px;
    padding: 0;
  }

  soql-structured-query .structured-query-where-token:focus-visible {
    outline: 1px solid var(--vscode-focusBorder, #007fd4);
    outline-offset: 2px;
  }

  soql-structured-query .structured-query-inline-remove {
    background: transparent;
    border: 0;
    color: var(--vscode-descriptionForeground, inherit);
    cursor: pointer;
    font: inherit;
    opacity: 0;
    padding: 0;
    position: absolute;
    right: 0;
    top: -1.2em;
    z-index: 1;
  }

  soql-structured-query .structured-query-inline-remove:focus-visible {
    opacity: 1;
    outline: 1px solid var(--vscode-focusBorder, #007fd4);
    outline-offset: 2px;
  }

  soql-structured-query .structured-query-where-leaf:hover > .structured-query-inline-remove,
  soql-structured-query .structured-query-where-leaf:focus-within > .structured-query-inline-remove,
  soql-structured-query .structured-query-order-controls:hover > .structured-query-inline-remove,
  soql-structured-query .structured-query-order-controls:focus-within > .structured-query-inline-remove {
    opacity: 1;
  }

  soql-structured-query .structured-query-inline-remove:hover,
  soql-structured-query .structured-query-inline-remove:focus-visible {
    background: var(--vscode-editorHoverWidget-background, #252526);
  }

  soql-structured-query .structured-query-where-leaf-editor soql-search-select {
    min-width: 0;
  }

  soql-structured-query .structured-query-where-leaf-editor vscode-single-select {
    min-width: 0;
  }

  soql-structured-query .structured-query-where-leaf-editor vscode-textfield {
    min-width: 0;
  }

  soql-structured-query .structured-query-where-leaf-editor vscode-textfield[data-date-value='datetime'] {
    flex: 0 0 15rem;
    min-width: 15rem;
  }

  soql-structured-query .structured-query-where-leaf-editor vscode-single-select[aria-label='Relative date literal'] {
    flex: 0 1 17rem;
    min-width: 12rem;
  }

  soql-structured-query .structured-query-where-leaf-editor vscode-textfield[aria-label='Relative date amount'] {
    flex: 0 1 7rem;
    min-width: 5rem;
  }

  soql-structured-query .structured-query-where-leaf-editor {
    align-items: center;
    display: grid;
    gap: 8px;
    grid-template-columns: minmax(8rem, 1.5fr) minmax(6rem, 1fr) minmax(10rem, 1.5fr) auto auto;
    max-inline-size: min(48rem, calc(100vw - 5rem));
  }

  soql-structured-query .structured-query-where-value-editor {
    align-items: center;
    display: flex;
    gap: 6px;
    min-inline-size: 0;
  }

  soql-structured-query .structured-query-where-value-editor > vscode-textfield {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  soql-structured-query .structured-query-where-operator,
  soql-structured-query .structured-query-parenthesis {
    font-weight: 700;
  }

  soql-structured-query .structured-query-where-validation {
    color: var(--vscode-inputValidation-errorForeground, #f48771);
    flex-basis: 100%;
    font-size: 0.9em;
  }

  soql-structured-query .structured-query-confirmation {
    align-items: center;
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  soql-structured-query button.structured-query-line {
    background: transparent;
    border: 0;
    cursor: pointer;
    font: inherit;
    padding: 0;
  }

  soql-structured-query button.structured-query-line[aria-current='true'] {
    background: var(--vscode-list-activeSelectionBackground, rgba(55, 148, 255, 0.2));
  }

  soql-structured-query button.structured-query-line:focus-visible {
    outline: 1px solid var(--vscode-focusBorder, #007fd4);
    outline-offset: 2px;
  }

  soql-structured-query .structured-query-keyword {
    font-weight: 700;
  }

  soql-structured-query .structured-query-select-header,
  soql-structured-query .structured-query-select-items > .structured-query-field {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query button.structured-query-select,
  soql-structured-query button.structured-query-field {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .structured-query-collapsed-marker {
    color: var(--structured-query-depth-color);
    font-weight: 700;
    opacity: 0.7;
  }

  soql-structured-query button.structured-query-collapsed-clause-label {
    color: var(--structured-query-depth-color);
  }

  soql-structured-query .scope-blue {
    color: var(--vscode-charts-blue, #3794ff);
  }
  soql-structured-query .scope-green {
    color: var(--vscode-charts-green, #89d185);
  }
  soql-structured-query .scope-purple {
    color: var(--vscode-charts-purple, #b180d7);
  }
  soql-structured-query .scope-yellow {
    color: var(--vscode-charts-yellow, #cca700);
  }

  soql-structured-query .structured-query-order-controls {
    align-items: center;
    display: inline-flex;
    flex-wrap: nowrap;
    gap: 0.5ch;
    max-width: 100%;
    position: relative;
  }

  soql-structured-query .structured-query-order-controls:not(:last-child)::after {
    content: ',';
  }

  soql-structured-query .structured-query-order-token {
    background: transparent;
    border: 0;
    color: inherit;
    cursor: pointer;
    font: inherit;
    padding: 0;
  }

  soql-structured-query .structured-query-order-token:focus-visible {
    outline: 1px solid var(--vscode-focusBorder, #007fd4);
    outline-offset: 2px;
  }

  soql-structured-query .structured-query-shadow-action {
    opacity: 0.58;
  }

  soql-structured-query .structured-query-shadow-clause {
    align-items: center;
    display: inline-flex;
    gap: 6px;
    opacity: 0.58;
  }

  soql-structured-query .structured-query-shadow-clause-active {
    opacity: 1;
  }

  soql-structured-query vscode-button.structured-query-action {
    block-size: 2.25rem;
    inline-size: 2.25rem;
    position: relative;
  }

  soql-structured-query .structured-query-clause-actions > vscode-button {
    block-size: 2.25rem;
    inline-size: 2.25rem;
  }

  soql-structured-query .structured-query-icon {
    block-size: 1em;
    inline-size: 1em;
  }

  soql-structured-query .structured-query-action:hover::after,
  soql-structured-query .structured-query-action:focus-visible::after {
    background: var(--vscode-editorHoverWidget-background, #252526);
    border: 1px solid var(--vscode-editorHoverWidget-border, #454545);
    border-radius: 3px;
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
    color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
    content: attr(data-tooltip);
    font-family: var(--vscode-font-family, sans-serif);
    font-size: var(--vscode-font-size, 13px);
    left: 0;
    padding: 4px 6px;
    pointer-events: none;
    position: absolute;
    top: calc(100% + 6px);
    white-space: nowrap;
    z-index: 3;
  }

  soql-structured-query .structured-query-order-controls soql-search-select {
    flex: 0 1 16rem;
    min-width: 8rem;
    width: 16rem;
  }

  .scope-navigator pre:focus-visible {
    outline: 1px solid var(--vscode-focusBorder, #007fd4);
    outline-offset: 2px;
  }

  .scope-highlight {
    background: var(--vscode-editor-findMatchHighlightBackground, rgba(234, 92, 0, 0.33));
    color: inherit;
    outline: 1px solid var(--vscode-focusBorder, transparent);
  }

  .scope-highlight[data-focused-scope-kind='query'] {
    background: rgba(55, 148, 255, 0.28);
  }

  .scope-highlight[data-focused-scope-kind='subquery'],
  .scope-highlight[data-focused-scope-kind='conjunctionGroup'] {
    background: rgba(177, 128, 215, 0.28);
  }

  .scope-highlight[data-focused-scope-kind='condition'],
  .scope-highlight[data-focused-scope-kind='selectItem'] {
    background: rgba(137, 209, 133, 0.24);
  }

  .control {
    display: grid;
    gap: 6px;
    grid-template-columns: 72px minmax(0, 1fr);
  }

  soql-builder-fields,
  soql-builder-from,
  soql-builder-limit,
  soql-builder-order-by,
  soql-builder-where {
    display: contents;
  }

  .where-control {
    grid-template-columns: 1fr;
  }

  .order-by-control {
    grid-template-columns: 1fr;
  }

  soql-builder-order-by .order-by-editor {
    display: grid;
    gap: 8px;
    margin: 0;
    min-width: 0;
    padding: 8px;
  }

  soql-builder-order-by .order-by-inputs {
    align-items: end;
    display: grid;
    gap: 8px;
    grid-template-columns: minmax(12rem, 2fr) repeat(2, minmax(8rem, 1fr)) auto auto;
  }

  soql-builder-order-by label {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  soql-builder-order-by .order-by-list {
    display: grid;
    gap: 6px;
    list-style: decimal;
    margin: 0;
    padding-inline-start: 2rem;
  }

  soql-builder-order-by .order-by-list li {
    color: var(--vscode-descriptionForeground, inherit);
  }

  soql-builder-where .where-editor {
    display: grid;
    gap: 8px;
    margin: 0;
    min-width: 0;
    padding: 8px;
    width: 100%;
  }

  soql-builder-where .where-row {
    align-items: end;
    display: grid;
    gap: 8px;
    grid-template-columns: 3rem auto auto minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr) auto 3rem auto;
    min-width: 0;
  }

  soql-builder-where label {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  soql-builder-where vscode-single-select,
  soql-builder-where vscode-textfield {
    min-width: 0;
    width: 100%;
  }

  soql-builder-where .where-grouping {
    width: 3rem;
  }

  soql-builder-where .where-negation-active {
    background-color: var(--vscode-button-background, #0e639c);
    border-color: var(--vscode-focusBorder, #007fd4);
    color: var(--vscode-button-foreground, #ffffff);
  }

  soql-builder-where .where-negation-active:hover {
    background-color: var(--vscode-button-hoverBackground, #1177bb);
  }

  soql-builder-where .grouping-preview {
    display: inline-flex;
    font-family: var(--vscode-editor-font-family, monospace);
    font-weight: 700;
    gap: 1px;
    min-width: 0.8rem;
  }

  soql-builder-where .grouping-level-0 {
    color: var(--vscode-charts-blue, #3794ff);
  }

  soql-builder-where .grouping-level-1 {
    color: var(--vscode-charts-green, #89d185);
  }

  soql-builder-where .grouping-level-2 {
    color: var(--vscode-charts-yellow, #cca700);
  }

  soql-builder-where .grouping-level-3 {
    color: var(--vscode-charts-purple, #b180d7);
  }

  soql-builder-where .where-editor > vscode-button {
    justify-self: start;
  }

  soql-builder-where .where-actions {
    border-bottom: 1px solid var(--vscode-widget-border, transparent);
    margin-bottom: 4px;
    padding-bottom: 12px;
  }

  soql-builder-fields .input,
  soql-builder-from .input,
  soql-builder-limit .input {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  soql-builder-from .required {
    color: var(--vscode-inputValidation-errorForeground, var(--vscode-errorForeground, #f48771));
    margin-inline-start: 2px;
  }

  soql-builder-limit .required {
    color: var(--vscode-inputValidation-errorForeground, var(--vscode-errorForeground, #f48771));
    margin-inline-start: 2px;
  }

  soql-builder-limit .limit-input {
    justify-items: start;
  }

  soql-builder-limit vscode-textfield {
    width: 8rem;
  }

  soql-builder-limit .all-rows-input {
    grid-column: 2;
  }

  soql-builder-limit .validation-error {
    color: var(--vscode-inputValidation-errorForeground, var(--vscode-errorForeground, #f48771));
    font-size: 0.92em;
  }

  soql-builder-from .status {
    color: var(--vscode-descriptionForeground, inherit);
    font-size: 0.92em;
  }

  soql-builder-fields .status {
    color: var(--vscode-descriptionForeground, inherit);
    font-size: 0.92em;
  }

  soql-builder-fields .validation-error {
    color: var(--vscode-inputValidation-errorForeground, var(--vscode-errorForeground, #f48771));
    font-size: 0.92em;
  }

  .field-actions {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  soql-builder-fields vscode-multi-select {
    max-inline-size: min(100%, 36rem);
    width: min(100%, 36rem);
  }

  soql-builder-from vscode-single-select {
    max-inline-size: min(100%, 36rem);
    width: fit-content;
  }

  label {
    font-weight: 600;
    padding-top: 4px;
  }

  soql-builder-where vscode-single-select,
  soql-builder-where vscode-multi-select {
    width: 100%;
  }

  .preview {
    min-width: 0;
  }

  .actions {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    grid-column: 1 / -1;
    margin-bottom: 8px;
  }

  .action-progress {
    align-items: center;
    display: inline-flex;
    gap: 4px;
  }

  vscode-progress-ring {
    height: 1em;
    width: 1em;
  }

  pre {
    background: var(--vscode-textCodeBlock-background, rgba(10, 10, 10, 0.4));
    border: 1px solid var(--vscode-widget-border, transparent);
    color: var(--vscode-editor-foreground, inherit);
    font-family: var(--vscode-editor-font-family, monospace);
    margin: 6px 0 0;
    min-height: 76px;
    overflow: auto;
    padding: 12px;
    white-space: pre-wrap;
  }

  .warning {
    background: var(--vscode-inputValidation-warningBackground, #352a05);
    border: 1px solid var(--vscode-inputValidation-warningBorder, #b89500);
    color: var(--vscode-inputValidation-warningForeground, inherit);
    padding: 10px;
  }

  .notification {
    max-width: 640px;
    padding: 12px;
  }

  .notification p,
  .notification ol {
    margin: 0 0 12px;
  }

  .info {
    background: var(--vscode-activityBarBadge-background, #007acc);
    color: var(--vscode-activityBarBadge-foreground, #fff);
  }

  @media (max-width: 750px) {
    .content {
      grid-template-columns: 1fr;
    }
  }
`;
