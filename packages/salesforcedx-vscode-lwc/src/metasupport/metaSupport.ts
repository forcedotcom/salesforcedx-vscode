/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type * as Declarationsalesforceeffectextutils from '@salesforce/effect-ext-utils';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type * as Declarationsalesforcevscodeservicesv2 from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { isString, isUndefined } from 'effect/Predicate';
import type * as DeclarationeffectSchema from 'effect/Schema';
import * as vscode from 'vscode';
import { type URI, Utils } from 'vscode-uri';
import { nls } from '../messages';

type XMLExtensionApi = {
  addXMLCatalogs: (catalogs: string[]) => void;
  addXMLFileAssociations: (fileAssociations: { systemId: string; pattern: string }[]) => void;
};

const getLocalFilePath = (extensionUri: URI, targetFileNames: string[]): string[] =>
  targetFileNames.map(name => Utils.joinPath(extensionUri, 'resources', 'static', name).toString());

/**
 * Checks the environment and configures RedHat XML extension
 * with LWC js-meta.xml schema support if a compatible version is installed.
 */
export const activateMetaSupport: (
  extensionUri: URI
) => Effect.Effect<
  void,
  | Declarationsalesforceeffectextutils.ExtensionNotFoundError
  | Declarationsalesforceeffectextutils.ExtensionActivationError
  | DeclarationeffectSchema.SchemaError,
  Declarationsalesforcevscodeservicesv2.ChannelService | ExtensionProviderService
> = Effect.fn('activateMetaSupport')(function* (extensionUri: URI) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channelService = yield* api.v2.services.ChannelService;

  // redHatExtension API reference: https://github.com/redhat-developer/vscode-xml/pull/292
  const redHatExtension = vscode.extensions.getExtension<XMLExtensionApi>('redhat.vscode-xml');
  if (isUndefined(redHatExtension)) {
    yield* channelService.appendToChannel(nls.localize('lightning_lwc_no_redhat_extension_found'));
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
  const pluginVersionNumber = redHatExtension.packageJSON['version'];

  if (!isString(pluginVersionNumber)) {
    yield* channelService.appendToChannel(nls.localize('lightning_lwc_no_redhat_extension_found'));
    return;
  }
  // checks if the installed plugin version is exactly 0.14.0 or 0.16+,
  // 0.15.0 has a regression and 0.13.0 or earlier versions are not supported
  const [major, minor] = pluginVersionNumber.split('.').map(i => parseInt(i, 10));

  if (major >= 1 || minor === 14 || minor >= 16) {
    const catalogs = getLocalFilePath(extensionUri, ['js-meta-home.xml']);
    const fileAssociations = [
      {
        systemId: getLocalFilePath(extensionUri, ['js-meta.xsd'])[0],
        pattern: '**/*js-meta.xml'
      }
    ];
    yield* Effect.tryPromise(async () => {
      const xmlApi = redHatExtension.isActive ? redHatExtension.exports : await redHatExtension.activate();
      xmlApi.addXMLCatalogs(catalogs);
      xmlApi.addXMLFileAssociations(fileAssociations);
    }).pipe(Effect.catch(() => channelService.appendToChannel(nls.localize('lightning_lwc_fail_redhat_extension'))));
  } else if (minor === 15) {
    yield* channelService.appendToChannel(nls.localize('lightning_lwc_redhat_extension_regression'));
  } else {
    yield* channelService.appendToChannel(nls.localize('lightning_lwc_deprecated_redhat_extension'));
  }
});
