/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

(() => {
  const vscode = acquireVsCodeApi();
  const filter = document.querySelector('#filter');
  const live = document.querySelector('#live');
  const status = document.querySelector('#status');
  const traceStatus = document.querySelector('#trace-status');
  const traceButtons = {
    start: document.querySelector('#trace-start'),
    extend: document.querySelector('#trace-extend'),
    changeLevel: document.querySelector('#trace-change'),
    manage: document.querySelector('#trace-manage')
  };
  const traceTooltips = ['start', 'extend'].map(action => ({
    action,
    control: document.querySelector(`#trace-${action}-control`),
    tooltip: document.querySelector(`#trace-${action}-tooltip`)
  }));
  const empty = document.querySelector('#empty');
  const body = document.querySelector('#logs tbody');
  const displayDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' });
  const displayExpiration = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
  const elementsByKey = new Map();
  let snapshot = { rows: [], loading: true, status: '' };
  let trace = { available: false };

  const renderTrace = () => {
    const { flag, error, available, durationHint = '' } = trace;
    const expiration = flag
      ? traceStatus.dataset.expiry.replace('{time}', displayExpiration.format(flag.expiration))
      : '';
    const summary = [expiration, flag?.debugLevel, error].filter(Boolean).join(' · ');
    if (traceStatus.textContent !== summary) traceStatus.textContent = summary;
    const durationAction = flag ? 'extend' : 'start';
    for (const { action, control, tooltip } of traceTooltips) {
      control.hidden = !available || action !== durationAction;
      const hint = control.hidden ? '' : durationHint;
      if (tooltip.textContent !== hint) tooltip.textContent = hint;
    }
    traceButtons.changeLevel.hidden = !flag;
    traceButtons.manage.hidden = !available;
  };

  const makeRow = key => {
    const row = document.createElement('tr');
    row.dataset.key = key;
    for (let index = 0; index < 6; index++) row.insertCell();
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'open-log';
    row.cells[1].append(open);
    row.cells[5].className = 'size';
    return { row, fields: [row.cells[0], open, ...Array.from(row.cells).slice(2)] };
  };

  const render = () => {
    const search = filter.value.trim().toLocaleLowerCase();
    const focused = document.activeElement;
    const visibleKeys = new Set();
    let position = body.firstElementChild;

    for (const entry of snapshot.rows) {
      const time = entry.time === null ? '' : displayDate.format(entry.time);
      const values = [time, entry.operation, entry.user, entry.result, entry.availability, entry.size];
      if (search && !values.join(' ').toLocaleLowerCase().includes(search)) continue;
      visibleKeys.add(entry.key);
      const element = elementsByKey.get(entry.key) ?? makeRow(entry.key);
      elementsByKey.set(entry.key, element);
      values.forEach((value, index) => {
        const field = element.fields[index];
        const text = value || '–';
        if (field.textContent !== text) field.textContent = text;
      });
      if (element.row !== position) body.insertBefore(element.row, position);
      position = element.row.nextElementSibling;
    }

    for (const [key, { row }] of elementsByKey) {
      if (visibleKeys.has(key)) continue;
      row.remove();
      elementsByKey.delete(key);
    }

    if (focused instanceof HTMLButtonElement && focused.isConnected && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }

    if (status.textContent !== snapshot.status) status.textContent = snapshot.status;
    status.hidden = !snapshot.status;
    empty.hidden = visibleKeys.size > 0;
    empty.textContent = snapshot.loading
      ? empty.dataset.loading
      : snapshot.rows.length
        ? empty.dataset.noMatch
        : empty.dataset.empty;
  };

  filter.value = vscode.getState()?.filter ?? '';
  filter.addEventListener('input', () => {
    vscode.setState({ filter: filter.value });
    render();
  });
  live.addEventListener('change', () => vscode.postMessage({ type: 'listen', enabled: live.checked }));
  for (const { control } of traceTooltips) {
    const resetTooltip = () => control.removeAttribute('data-tooltip-dismissed');
    control.addEventListener('pointerenter', resetTooltip);
    control.addEventListener('focusin', resetTooltip);
  }
  document.addEventListener('keydown', ({ key }) => {
    if (key !== 'Escape') return;
    for (const { control } of traceTooltips) {
      if (control.matches(':hover, :focus-within')) control.setAttribute('data-tooltip-dismissed', '');
    }
  });
  for (const [action, button] of Object.entries(traceButtons)) {
    button.addEventListener('click', () => {
      for (const control of Object.values(traceButtons)) control.disabled = true;
      vscode.postMessage({ type: 'trace', target: trace.target, request: { action, traceFlagId: trace.flag?.id } });
    });
  }
  body.addEventListener('click', event => {
    const row = event.target.closest('tr[data-key]');
    if (row) vscode.postMessage({ type: 'open', key: row.dataset.key });
  });
  window.addEventListener('message', event => {
    if (event.data.type === 'trace') {
      trace = event.data;
      renderTrace();
      return;
    }
    if (event.data.type === 'trace-complete') {
      for (const button of Object.values(traceButtons)) button.disabled = false;
      return;
    }
    snapshot = event.data;
    live.checked = snapshot.listening;
    render();
  });

  vscode.postMessage({ type: 'ready' });
})();
