/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FrameCommand } from '../../../src/commands/frameCommand';

describe('Frame command', () => {
  it('requests the specified stack frame', () => {
    const command = new FrameCommand('07cFAKE', 1);
    expect(command.getCommandUrl()).toBe('services/debug/v41.0/frame/07cFAKE');
    expect(command.getQueryString()).toBe('stackFrame=1');
  });
});
