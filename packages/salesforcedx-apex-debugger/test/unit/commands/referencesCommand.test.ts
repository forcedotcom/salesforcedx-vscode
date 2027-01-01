/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ReferencesCommand } from '../../../src/commands/referencesCommand';

describe('References command', () => {
  it('builds the references request', () => {
    const command = new ReferencesCommand('07cFAKE');
    expect(command.getCommandUrl()).toBe('services/debug/v41.0/references/07cFAKE');
    expect(command.getRequest()).toBe(JSON.stringify({ getReferencesRequest: { reference: [] } }));
  });
});
