/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TraceFlagItem } from '@salesforce/vscode-services/v2';
import type * as vscode from 'vscode';
import { buildTooltip, selectCurrentUserFlag } from '../../../src/statusBar/traceFlagStatusBar';

vi.mock('vscode', async importOriginal => ({
  ...(await importOriginal<typeof vscode>()),
  MarkdownString: class {
    public value = '';

    public appendMarkdown(value: string) {
      this.value += value;
      return this;
    }
  }
}));

const future = new Date(Date.now() + 60_000);

const makeFlag = (
  logType: TraceFlagItem['logType'],
  tracedEntityId: TraceFlagItem['tracedEntityId'],
  overrides: Partial<TraceFlagItem> = {}
): TraceFlagItem => ({
  id: `id-${logType}-${tracedEntityId}`,
  logType,
  tracedEntityId,
  expirationDate: future,
  isActive: true,
  ...overrides
});

const CURRENT_USER = '005CURRENT';
const OTHER_USER = '005OTHER';

describe('buildTooltip', () => {
  const collectorState = { isCollecting: true, collectedCount: 1 };

  it.each([
    ['a command link', '[noop](command:example.noop)', '&#91;noop&#93;&#40;command&#58;example&#46;noop&#41;'],
    [
      'a Markdown link',
      '[link](https://example.invalid)',
      '&#91;link&#93;&#40;https&#58;&#47;&#47;example&#46;invalid&#41;'
    ],
    ['a bare URL', 'https://example.invalid', 'https&#58;&#47;&#47;example&#46;invalid'],
    [
      'an image',
      '![image](https://example.invalid)',
      '&#33;&#91;image&#93;&#40;https&#58;&#47;&#47;example&#46;invalid&#41;'
    ],
    ['HTML', '<b>name</b>', '&#60;b&#62;name&#60;&#47;b&#62;'],
    ['a section separator', 'First\n\n---\n\nLast', 'First&#10;&#10;&#45;&#45;&#45;&#10;&#10;Last']
  ])('renders a name containing %s as literal text', (_label, tracedEntityName, escaped) => {
    const flag = makeFlag('USER_DEBUG', OTHER_USER, { tracedEntityName });
    const tooltip = buildTooltip([flag], collectorState, CURRENT_USER);

    expect(tooltip.value).toContain(`\n- ${escaped} [Remove]`);
    expect(tooltip.value).not.toContain(tracedEntityName);
  });

  it('renders either ID as literal text when the name is missing', () => {
    const entityId = makeFlag('USER_DEBUG', 'entity[id]');
    const flagId = makeFlag('USER_DEBUG', undefined, { id: 'flag[id]' });
    const tooltip = buildTooltip([entityId, flagId], collectorState, CURRENT_USER);

    expect(tooltip.value).toContain('\n- entity&#91;id&#93; [Remove]');
    expect(tooltip.value).toContain('\n- flag&#91;id&#93; [Remove]');
  });

  it('trusts only the built-in links and keeps the Remove argument inside its URI', () => {
    const flag = makeFlag('USER_DEBUG', OTHER_USER, { id: 'flag) with spaces' });
    const tooltip = buildTooltip([flag], collectorState, CURRENT_USER);
    const commands = [
      'sf.apex.traceFlags.createForCurrentUser',
      'sf.apex.traceFlags.createForUser',
      'sf.apex.traceFlags.deleteForId',
      'sf.apex.traceFlags.open',
      'sf.apex.log.openFolder'
    ];

    expect(tooltip.isTrusted).toEqual({ enabledCommands: commands });
    expect(Array.from(tooltip.value.matchAll(/\]\(<?command:([\w.]+)/g), match => match[1]).toSorted()).toEqual(
      commands.toSorted()
    );
    expect(tooltip.value).toContain(
      '[Remove](<command:sf.apex.traceFlags.deleteForId?%5B%22flag)%20with%20spaces%22%5D>)'
    );
  });
});

describe('selectCurrentUserFlag', () => {
  it('returns undefined when records are empty', () => {
    expect(selectCurrentUserFlag([], CURRENT_USER)).toBeUndefined();
  });

  it('returns the DEVELOPER_LOG flag for the current user', () => {
    const flag = makeFlag('DEVELOPER_LOG', CURRENT_USER);
    expect(selectCurrentUserFlag([flag], CURRENT_USER)).toBe(flag);
  });

  it('ignores DEVELOPER_LOG flags belonging to another user', () => {
    const otherFlag = makeFlag('DEVELOPER_LOG', OTHER_USER);
    expect(selectCurrentUserFlag([otherFlag], CURRENT_USER)).toBeUndefined();
  });

  it('returns USER_DEBUG flags for the current user', () => {
    const userDebugFlag = makeFlag('USER_DEBUG', CURRENT_USER);
    expect(selectCurrentUserFlag([userDebugFlag], CURRENT_USER)).toBe(userDebugFlag);
  });

  it('returns current user flag even when another user has one with a later expiry', () => {
    const currentFlag = makeFlag('DEVELOPER_LOG', CURRENT_USER, {
      expirationDate: new Date(Date.now() + 60_000)
    });
    const otherFlag = makeFlag('DEVELOPER_LOG', OTHER_USER, {
      expirationDate: new Date(Date.now() + 3_600_000)
    });
    // records sorted by expiry desc — other user's flag comes first
    expect(selectCurrentUserFlag([otherFlag, currentFlag], CURRENT_USER)).toBe(currentFlag);
  });

  it('returns current user USER_DEBUG flag even when another user has DEVELOPER_LOG', () => {
    const currentUserDebug = makeFlag('USER_DEBUG', CURRENT_USER);
    const otherDevLog = makeFlag('DEVELOPER_LOG', OTHER_USER);
    expect(selectCurrentUserFlag([otherDevLog, currentUserDebug], CURRENT_USER)).toBe(currentUserDebug);
  });
});
