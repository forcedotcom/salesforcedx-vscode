/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as vscode from 'vscode';
import { Utils, type URI } from 'vscode-uri';
import { nls } from '../../messages';

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const logPanelHtml = (webview: vscode.Webview, media: URI, script: URI): string => {
  const filter = escapeHtml(nls.localize('log_panel_filter'));
  const title = escapeHtml(nls.localize('log_get_title'));
  const resource = (name: string) => webview.asWebviewUri(Utils.joinPath(media, name)).toString();
  const scriptUri = webview.asWebviewUri(script).toString();
  return `<!DOCTYPE html>
<html lang="${escapeHtml(vscode.env.language)}">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource};">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="${resource('panel.css')}">
  <title>${title}</title>
</head>
<body>
  <main id="apex-log-panel" class="apex-log-panel">
    <div class="apex-log-panel__toolbar">
      <input id="filter" class="apex-log-panel__filter" type="search" aria-label="${filter}" placeholder="${filter}" aria-controls="logs">
      <label class="apex-log-panel__live-label" title="${escapeHtml(nls.localize('log_panel_live_hint'))}">
        <input id="live" class="apex-log-panel__live-checkbox" type="checkbox" checked> ${escapeHtml(nls.localize('log_panel_live'))}
      </label>
      <div class="apex-log-panel__trace-controls">
        <span id="trace-status" class="apex-log-panel__trace-status" role="status"
          data-expiry="${escapeHtml(nls.localize('log_panel_trace_expiry', '{time}'))}"></span>
        <span id="trace-start-control" class="apex-log-panel__trace-tooltip-anchor" hidden>
          <button type="button" id="trace-start" class="apex-log-panel__trace-button" aria-describedby="trace-start-tooltip">
            ${escapeHtml(nls.localize('log_panel_trace_start'))}
          </button>
          <span id="trace-start-tooltip" class="apex-log-panel__trace-tooltip" role="tooltip"></span>
        </span>
        <span id="trace-extend-control" class="apex-log-panel__trace-tooltip-anchor" hidden>
          <button type="button" id="trace-extend" class="apex-log-panel__trace-button" aria-describedby="trace-extend-tooltip">
            ${escapeHtml(nls.localize('log_panel_trace_extend'))}
          </button>
          <span id="trace-extend-tooltip" class="apex-log-panel__trace-tooltip" role="tooltip"></span>
        </span>
        <button type="button" id="trace-change" class="apex-log-panel__trace-button" hidden>
          ${escapeHtml(nls.localize('log_panel_trace_change'))}
        </button>
        <button type="button" id="trace-manage" class="apex-log-panel__trace-button" hidden>
          ${escapeHtml(nls.localize('log_panel_trace_manage'))}
        </button>
      </div>
    </div>
    <div id="status" class="apex-log-panel__message" role="status" hidden></div>
    <div class="apex-log-panel__table-scroll">
      <table id="logs" class="apex-log-panel__table" aria-label="${title}">
        <thead>
          <tr>
            <th scope="col" class="apex-log-panel__cell apex-log-panel__cell--heading" aria-sort="descending">${escapeHtml(nls.localize('log_panel_time'))} <span aria-hidden="true">↓</span></th>
            <th scope="col" class="apex-log-panel__cell apex-log-panel__cell--heading">${escapeHtml(nls.localize('log_panel_operation'))}</th>
            <th scope="col" class="apex-log-panel__cell apex-log-panel__cell--heading">${escapeHtml(nls.localize('log_panel_user'))}</th>
            <th scope="col" class="apex-log-panel__cell apex-log-panel__cell--heading">${escapeHtml(nls.localize('log_panel_result'))}</th>
            <th scope="col" class="apex-log-panel__cell apex-log-panel__cell--heading">${escapeHtml(nls.localize('log_panel_availability'))}</th>
            <th scope="col" class="apex-log-panel__cell apex-log-panel__cell--heading apex-log-panel__cell--size">${escapeHtml(nls.localize('log_panel_size'))}</th>
          </tr>
        </thead>
        <tbody></tbody>
      </table>
      <p id="empty" class="apex-log-panel__message apex-log-panel__message--empty" data-loading="${escapeHtml(nls.localize('log_panel_loading'))}"
        data-empty="${escapeHtml(nls.localize('log_get_no_logs'))}"
        data-no-match="${escapeHtml(nls.localize('log_panel_no_match'))}">${escapeHtml(nls.localize('log_panel_loading'))}</p>
    </div>
  </main>
  <script src="${scriptUri}"></script>
</body>
</html>`;
};
