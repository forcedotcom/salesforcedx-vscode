/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Config from 'effect/Config';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Effect from 'effect/Effect';
import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { nls } from '../messages';

export const generateVerificationCode = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex').slice(0, 4);

export const showVerificationCodeIfNeeded = async (): Promise<void> => {
  const codeBuilderState = Config.String('CODE_BUILDER_STATE').pipe(
    Config.withDefault(''),
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv()),
    Effect.runSync
  );
  if (codeBuilderState) {
    const code = generateVerificationCode(codeBuilderState);
    const message = nls.localize('org_login_web_verification_code_message', code);
    await vscode.window.showInformationMessage(message, { modal: true }, 'OK');
  }
};
