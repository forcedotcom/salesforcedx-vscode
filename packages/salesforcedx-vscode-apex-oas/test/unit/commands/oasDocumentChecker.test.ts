/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { FsService, FsServiceError, MetadataRegistryService } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { URI } from 'vscode-uri';
import { validateOpenApiDocument } from '../../../src/commands/oasDocumentChecker';
import { OasValidationFailed } from '../../../src/errors';
import { nls } from '../../../src/messages/nls';
import { OasDiagnosticsService } from '../../../src/services/oasDiagnosticsService';

const xmlUri = URI.file('/workspace/Test.externalServiceRegistration-meta.xml');
const yamlUri = URI.file('/workspace/Test.yaml');

const validateDocument = (uri: URI, readFile: FsService['Service']['readFile'], isDecomposed = false) =>
  validateOpenApiDocument(uri).pipe(
    Effect.provideService(ExtensionProviderService, {
      getServicesApi: Effect.succeed({
        v2: {
          services: {
            FsService,
            MetadataRegistryService,
            NotificationModeService: Effect.succeed({ showSuccessNotification: () => Effect.void })
          }
        }
      })
    } as unknown as ExtensionProviderService['Service']),
    Effect.provideService(FsService, { readFile } as FsService['Service']),
    Effect.provideService(MetadataRegistryService, {
      getRegistryAccess: () =>
        Effect.succeed({
          getTypeByName: () => ({ strategies: { decomposition: isDecomposed ? 'topLevel' : undefined } })
        })
    } as unknown as MetadataRegistryService['Service']),
    Effect.provideService(OasDiagnosticsService, { replace: () => Effect.void })
  );

const validateXml = (content: ReturnType<FsService['Service']['readFile']>) =>
  validateDocument(xmlUri, () => content).pipe(Effect.flip, Effect.runPromise);

describe('validateOpenApiDocument registration provider validation', () => {
  it.each([xmlUri, yamlUri])('validates OpenAPI YAML from $path', async uri => {
    const yaml = `openapi: 3.0.0
info:
  title: "Pets & <friends>"
  version: '1.0.0'
  description: Lists the available pets.
servers:
  - url: /services/apexrest
paths: {}
`;
    const isDecomposed = uri === yamlUri;
    const schema = isDecomposed ? '' : `<schema>${yaml.replace('&', '&amp;').replace('<', '&lt;')}</schema>`;
    const xml = `<ExternalServiceRegistration xmlns="http://soap.sforce.com/2006/04/metadata">
  <registrationProviderType>AuraEnabled</registrationProviderType>
  ${schema}
</ExternalServiceRegistration>`;
    const readFile = vi.fn<FsService['Service']['readFile']>(filePath =>
      Effect.succeed(filePath === xmlUri.fsPath ? xml : yaml)
    );

    await validateDocument(uri, readFile, isDecomposed).pipe(Effect.runPromise);

    expect(readFile.mock.calls).toEqual(isDecomposed ? [[xmlUri.fsPath], [yamlUri.fsPath]] : [[xmlUri.fsPath]]);
  });

  it.each(['Custom', 'ApexRest', 'AuraEnabled'])(
    'accepts %s before checking for an embedded OAS document',
    async provider => {
      const error = await validateXml(
        Effect.succeed(
          `<ExternalServiceRegistration xmlns="http://soap.sforce.com/2006/04/metadata"><registrationProviderType>${provider}</registrationProviderType></ExternalServiceRegistration>`
        )
      );

      expect(error).toEqual(new OasValidationFailed({ message: nls.localize('no_oas_doc_in_file') }));
    }
  );

  it.each([
    '',
    'not XML',
    '<Other/>',
    '<ExternalServiceRegistration/>',
    '<ExternalServiceRegistration><label>Test</label></ExternalServiceRegistration>',
    ...['Invalid', '', '123', 'true', '<nested>Custom</nested>'].map(
      value =>
        `<ExternalServiceRegistration><registrationProviderType>${value}</registrationProviderType></ExternalServiceRegistration>`
    ),
    '<ExternalServiceRegistration><registrationProviderType>Custom</registrationProviderType><registrationProviderType>ApexRest</registrationProviderType></ExternalServiceRegistration>',
    '<ExternalServiceRegistration><registrationProviderType'
  ])('maps invalid registration XML %p to the localized validation failure', async xml => {
    expect(await validateXml(Effect.succeed(xml))).toEqual(
      new OasValidationFailed({ message: nls.localize('invalid_file_for_generating_oas_doc') })
    );
  });

  it('maps an unreadable registration file to the same localized validation failure', async () => {
    expect(
      await validateXml(
        Effect.fail(
          new FsServiceError({
            cause: new Error('read failed'),
            message: 'read failed',
            function: 'readFile',
            filePath: xmlUri.fsPath
          })
        )
      )
    ).toEqual(new OasValidationFailed({ message: nls.localize('invalid_file_for_generating_oas_doc') }));
  });
});
