/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { TelemetryServiceInterface } from '@salesforce/vscode-service-provider';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { TelemetryService } from './telemetryService';

const getTelemetryServiceForKey = (key: string | undefined): Promise<TelemetryServiceInterface> => {
  Console.log(`key: ${key}`).pipe(Effect.runSync);
  return Promise.resolve(TelemetryService.getInstance(key));
};

export const registerGetTelemetryServiceCommand = () =>
  vscode.commands.registerCommand(
    'sf.vscode.core.get.telemetry',
    async (key: string | undefined): Promise<TelemetryService> =>
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      (await getTelemetryServiceForKey(key)) as TelemetryService
  );
