/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';

const RegistrationProviderType = Schema.Literal('Custom', 'ApexRest', 'AuraEnabled');

export const ExternalServiceRegistrationXml = Schema.Struct({
  ExternalServiceRegistration: Schema.Struct({
    registrationProviderType: RegistrationProviderType
  })
});

export type ApexOASInfo = {
  description: string;
};

export type ExternalServiceOperation = {
  name: string;
  active: boolean;
};
