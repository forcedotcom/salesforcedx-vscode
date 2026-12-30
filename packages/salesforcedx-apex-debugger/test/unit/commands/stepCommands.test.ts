/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { StepIntoCommand, StepOutCommand, StepOverCommand } from '../../../src/commands/stepCommands';

describe('Step commands', () => {
  it.each([
    [StepIntoCommand, 'into'],
    [StepOutCommand, 'out'],
    [StepOverCommand, 'over']
  ])('uses the step API with the requested step type (%s)', (Command, stepType) => {
    const command = new Command('07cFAKE');
    expect(command.getCommandUrl()).toBe('services/debug/v41.0/step/07cFAKE');
    expect(command.getQueryString()).toBe(`type=${stepType}`);
  });
});
