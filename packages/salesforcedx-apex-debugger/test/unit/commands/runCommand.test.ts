/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { RunCommand } from '../../../src/commands/runCommand';

describe('Run command', () => {
  it('builds the run API path', () => {
    expect(new RunCommand('07cFAKE').getCommandUrl()).toBe('services/debug/v41.0/run/07cFAKE');
  });
});
