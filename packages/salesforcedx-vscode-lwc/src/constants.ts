/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';

export const log = (message: string) => Console.log(message).pipe(Effect.runSync);
