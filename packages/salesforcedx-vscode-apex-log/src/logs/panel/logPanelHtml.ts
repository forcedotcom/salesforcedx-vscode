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
  <main id="apex-log-panel">
    <div class="toolbar">
      <input id="filter" type="search" aria-label="${filter}" placeholder="${filter}" aria-controls="logs">
      <label class="live-control" title="${escapeHtml(nls.localize('log_panel_live_hint'))}">
        <input id="live" type="checkbox" checked> ${escapeHtml(nls.localize('log_panel_live'))}
      </label>
      <div class="trace-controls">
        <span id="trace-status" role="status"
          data-expiry="${escapeHtml(nls.localize('log_panel_trace_expiry', '{time}'))}"></span>
        <span id="trace-start-control" class="trace-tooltip-control" hidden>
          <button type="button" id="trace-start" class="trace-button" aria-describedby="trace-start-tooltip">
            ${escapeHtml(nls.localize('log_panel_trace_start'))}
          </button>
          <span id="trace-start-tooltip" class="trace-tooltip" role="tooltip"></span>
        </span>
        <span id="trace-extend-control" class="trace-tooltip-control" hidden>
          <button type="button" id="trace-extend" class="trace-button" aria-describedby="trace-extend-tooltip">
            ${escapeHtml(nls.localize('log_panel_trace_extend'))}
          </button>
          <span id="trace-extend-tooltip" class="trace-tooltip" role="tooltip"></span>
        </span>
        <button type="button" id="trace-change" class="trace-button" hidden>
          ${escapeHtml(nls.localize('log_panel_trace_change'))}
        </button>
        <button type="button" id="trace-manage" class="trace-button" hidden>
          ${escapeHtml(nls.localize('log_panel_trace_manage'))}
        </button>
      </div>
    </div>
    <div id="status" role="status" hidden></div>
    <div class="table-scroll">
      <table id="logs" aria-label="${title}">
        <thead>
          <tr>
            <th scope="col" aria-sort="descending">${escapeHtml(nls.localize('log_panel_time'))} <span aria-hidden="true">↓</span></th>
            <th scope="col">${escapeHtml(nls.localize('log_panel_operation'))}</th>
            <th scope="col">${escapeHtml(nls.localize('log_panel_user'))}</th>
            <th scope="col">${escapeHtml(nls.localize('log_panel_result'))}</th>
            <th scope="col">${escapeHtml(nls.localize('log_panel_availability'))}</th>
            <th scope="col" class="size">${escapeHtml(nls.localize('log_panel_size'))}</th>
          </tr>
        </thead>
        <tbody></tbody>
      </table>
      <p id="empty" data-loading="${escapeHtml(nls.localize('log_panel_loading'))}"
        data-empty="${escapeHtml(nls.localize('log_get_no_logs'))}"
        data-no-match="${escapeHtml(nls.localize('log_panel_no_match'))}">${escapeHtml(nls.localize('log_panel_loading'))}</p>
    </div>
  </main>
  <script src="${scriptUri}"></script>
</body>
</html>`;
};
