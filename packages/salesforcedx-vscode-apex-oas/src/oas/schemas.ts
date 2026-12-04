/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';

export const RegistrationProviderType = Schema.Literals(['Custom', 'ApexRest', 'AuraEnabled']);
export type RegistrationProviderType = typeof RegistrationProviderType.Type;

export const ExternalServiceRegistrationXml = Schema.Struct({
  ExternalServiceRegistration: Schema.Struct({
    registrationProviderType: RegistrationProviderType
  })
});

export type ApexOASResource = 'CLASS' | 'MULTI CLASSES' | 'METHOD or PROPERTY' | 'FOLDER';

export type ApexOASInfo = {
  description: string;
};

export type ExternalServiceOperation = {
  name: string;
  active: boolean;
};

export type PromptGenerationResult = {
  callCounts: number;
  maxBudget: number;
};

// to be populated with more discussed metrics
export type PromptGenerationStrategyBid = {
  result: PromptGenerationResult;
};

type HttpRequestMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export const httpMethodMap: Record<string, HttpRequestMethod> = {
  HttpGet: 'get',
  HttpPost: 'post',
  HttpPut: 'put',
  HttpPatch: 'patch',
  HttpDelete: 'delete'
} as const;
