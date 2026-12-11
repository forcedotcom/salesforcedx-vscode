/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type * as Declarationtypes from '../types';
import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import type * as DeclarationeffectEffect from 'effect/Effect';
import type * as DeclarationeffectOption from 'effect/Option';
import type * as DeclarationeffectSchema from 'effect/Schema';
import type * as Declarationvscode from 'vscode';
import type * as Declarationvscodeuri from 'vscode-uri';
import { getCliArgsFromJestArgs } from './getCliArgsFromJestArgs';
import { getLwcTestRunnerExecutable } from './getLwcTestRunnerExecutable';
import { getTestWorkspaceFolder } from './getTestWorkspaceFolder';

const workspace: {
  getCliArgsFromJestArgs: (jestArgs: string[], testRunType: Declarationtypes.TestRunType) => string[];
  getLwcTestRunnerExecutable: (
    cwd: string
  ) => DeclarationeffectEffect.Effect<
    DeclarationeffectOption.Option<string>,
    | Declarationsalesforceeffectextutils.ExtensionNotFoundError
    | Declarationsalesforceeffectextutils.ExtensionActivationError
    | DeclarationeffectSchema.SchemaError,
    Declarationsalesforcevscodeservicesv2.FsService | Declarationsalesforceeffectextutils.ExtensionProviderService
  >;
  getTestWorkspaceFolder: (
    testUri: Declarationvscodeuri.URI | undefined
  ) => DeclarationeffectEffect.Effect<
    Declarationvscode.WorkspaceFolder | undefined,
    | Declarationsalesforceeffectextutils.ExtensionNotFoundError
    | Declarationsalesforceeffectextutils.ExtensionActivationError
    | DeclarationeffectSchema.SchemaError,
    | Declarationsalesforcevscodeservicesv2.WorkspaceService
    | Declarationsalesforceeffectextutils.ExtensionProviderService
  >;
} = {
  getCliArgsFromJestArgs,
  getLwcTestRunnerExecutable,
  getTestWorkspaceFolder
};

export { workspace };
