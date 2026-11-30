/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { closeExtensionScope, ExtensionProviderService, getExtensionScope } from '@salesforce/effect-ext-utils';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Scope from 'effect/Scope';
import type * as vscode from 'vscode';
import { aliasListCommand } from './commands/aliasList';
import { orgLoginAccessTokenCommand } from './commands/auth/orgLoginAccessToken';
import { orgLoginWebCommand } from './commands/auth/orgLoginWeb';
import { orgLoginWebDevHubCommand } from './commands/auth/orgLoginWebDevHub';
import { orgLogoutAllCommand, orgLogoutDefaultCommand } from './commands/auth/orgLogout';
import { orgCreateCommand } from './commands/orgCreate';
import { orgDeleteDefaultCommand, orgDeleteUsernameCommand } from './commands/orgDelete';
import { orgDisplayDefaultCommand, orgDisplayUsernameCommand } from './commands/orgDisplay';
import { orgListCleanCommand } from './commands/orgList';
import { orgOpenCommand } from './commands/orgOpen';
import {
  ORG_DISPLAY_DEFAULT_COMMAND,
  ORG_DISPLAY_USERNAME_COMMAND,
  ORG_LOGIN_ACCESS_TOKEN_COMMAND,
  ORG_LOGIN_WEB_COMMAND,
  ORG_LOGIN_WEB_DEV_HUB,
  ORG_LOGOUT_ALL_COMMAND,
  ORG_LOGOUT_DEFAULT_COMMAND,
  ORG_OPEN_COMMAND
} from './constants';
import { buildAllServicesLayer, disposeOrgRuntime, getOrgRuntime, setAllServicesLayer } from './extensionProvider';
import { createOrgPicker, setDefaultOrg } from './orgPicker/orgList';
import { checkForSoonToBeExpiredOrgs } from './util/orgUtil';

/** Initialize org picker and org status bar */
const initializeStatusBarItems = Effect.gen(function* () {
  const extensionScope = yield* getExtensionScope();
  yield* Effect.forkIn(createOrgPicker(), extensionScope);

  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  yield* api.v2.services.registerCommandWithRuntime(getOrgRuntime())('sf.set.default.org', setDefaultOrg);

  // alert user about orgs that are expiring soon
  yield* Effect.forkIn(checkForSoonToBeExpiredOrgs(), extensionScope);
});

export const activate = (extensionContext: vscode.ExtensionContext): Promise<void> => {
  Console.log('Salesforce Org Management extension activated').pipe(Effect.runSync);

  const extensionScope = Effect.runSync(getExtensionScope());
  setAllServicesLayer(buildAllServicesLayer(extensionContext));
  return getOrgRuntime().runPromise(Scope.provide(extensionScope)(activation()));
};

const activation = Effect.fn('activation:salesforcedx-vscode-org')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const registerCommand = api.v2.services.registerCommandWithRuntime(getOrgRuntime());
  yield* registerCommand('sf.alias.list', aliasListCommand);
  yield* registerCommand('sf.org.create', orgCreateCommand);
  yield* registerCommand('sf.org.delete.default', orgDeleteDefaultCommand);
  yield* registerCommand('sf.org.delete.username', orgDeleteUsernameCommand);
  yield* registerCommand('sf.org.list.clean', orgListCleanCommand);
  yield* registerCommand(ORG_OPEN_COMMAND, orgOpenCommand);
  yield* registerCommand(ORG_LOGIN_WEB_COMMAND, orgLoginWebCommand);
  yield* registerCommand(ORG_LOGIN_WEB_DEV_HUB, orgLoginWebDevHubCommand);
  yield* registerCommand(ORG_LOGOUT_ALL_COMMAND, orgLogoutAllCommand);
  yield* registerCommand(ORG_LOGOUT_DEFAULT_COMMAND, orgLogoutDefaultCommand);
  yield* registerCommand(ORG_DISPLAY_DEFAULT_COMMAND, orgDisplayDefaultCommand);
  yield* registerCommand(ORG_LOGIN_ACCESS_TOKEN_COMMAND, orgLoginAccessTokenCommand);
  yield* registerCommand(ORG_DISPLAY_USERNAME_COMMAND, orgDisplayUsernameCommand);

  // Initialize org picker and status bar
  yield* initializeStatusBarItems;
});

export const deactivate = async (): Promise<void> => {
  Effect.runSync(closeExtensionScope());
  await disposeOrgRuntime();
  Console.log('Salesforce Org Management extension deactivated').pipe(Effect.runSync);
};
