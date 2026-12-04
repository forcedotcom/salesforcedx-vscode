/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import { messages } from './i18n';
import { Localization, Message } from './localization';

function loadMessageBundle(): Message {
  try {
    return new Message(messages);
  } catch (e) {
    Console.error('Cannot find messages in i18n module').pipe(Effect.runSync);
    throw e;
  }
}

export const nls = new Localization(loadMessageBundle());
