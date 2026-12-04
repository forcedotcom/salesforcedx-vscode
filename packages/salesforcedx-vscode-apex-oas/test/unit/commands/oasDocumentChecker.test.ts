/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import { FsService, FsServiceError } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { URI } from 'vscode-uri';
import { validateOpenApiDocument } from '../../../src/commands/oasDocumentChecker';
import { OasValidationFailed } from '../../../src/errors';
import { nls } from '../../../src/messages/nls';

const xmlUri = URI.file('/workspace/Test.externalServiceRegistration-meta.xml');

const validateXml = (content: Effect.Effect<string, unknown>) =>
  validateOpenApiDocument(xmlUri).pipe(
    Effect.provideService(ExtensionProviderService, {
      getServicesApi: Effect.succeed({
        v2: {
          services: {
            FsService,
            NotificationModeService: Effect.succeed({})
          }
        }
      })
    } as unknown as ExtensionProviderService['Service']),
    Effect.provideService(FsService, { readFile: () => content } as unknown as FsService['Service']),
    Effect.flip,
    Effect.runPromise
  );

describe('validateOpenApiDocument registration provider validation', () => {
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
