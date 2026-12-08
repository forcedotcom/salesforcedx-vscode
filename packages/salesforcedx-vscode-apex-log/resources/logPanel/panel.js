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
  const empty = document.querySelector('#empty');
  const body = document.querySelector('#logs tbody');
  const displayDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' });
  const elementsByKey = new Map();
  let snapshot = { rows: [], loading: true, status: '' };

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
  body.addEventListener('click', event => {
    const row = event.target.closest('tr[data-key]');
    if (row) vscode.postMessage({ type: 'open', key: row.dataset.key });
  });
  window.addEventListener('message', event => {
    snapshot = event.data;
    live.checked = snapshot.listening;
    render();
  });

  vscode.postMessage({ type: 'ready' });
})();
