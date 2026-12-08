/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { containerTest } from './containerFixtures';
import { noOrgDesktopTest } from './desktopFixtures';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';

export const isContainer = Config.String('VSCODE_CONTAINER').pipe(
  Config.withDefault('0'),
  Effect.map(value => value === '1'),
  Effect.runSync
);

/** Runs on `noOrgDesktopTest` normally; on `containerTest` when driving the Code Builder container. */
export const test = isContainer ? containerTest : noOrgDesktopTest;
