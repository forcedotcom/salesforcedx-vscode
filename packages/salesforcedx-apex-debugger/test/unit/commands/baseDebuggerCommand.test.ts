/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { BaseDebuggerCommand } from '../../../src/commands/baseDebuggerCommand';
import { type DebuggerRequest } from '../../../src/commands/protocol';

class DummyCommand extends BaseDebuggerCommand {}

describe('Base command', () => {
  it('builds the debugger API path', () => {
    const command = new DummyCommand('dummy', '07cFAKE');
    expect(command.getCommandUrl()).toBe('services/debug/v41.0/dummy/07cFAKE');
    expect(command.getQueryString()).toBeUndefined();
    expect(command.getRequest()).toBeUndefined();
  });

  it('keeps the query string and serializes the body', () => {
    const request: DebuggerRequest = { getReferencesRequest: { reference: [] } };
    const command = new DummyCommand('dummy2', '07cFAKE', 'param=whoops', request);
    expect(command.getQueryString()).toBe('param=whoops');
    expect(command.getRequest()).toBe(JSON.stringify(request));
  });
});
