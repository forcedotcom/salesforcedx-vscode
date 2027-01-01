/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { StateCommand } from '../../../src/commands/stateCommand';

describe('State command', () => {
  it('builds the state API path', () => {
    expect(new StateCommand('07cFAKE').getCommandUrl()).toBe('services/debug/v41.0/state/07cFAKE');
  });
});
