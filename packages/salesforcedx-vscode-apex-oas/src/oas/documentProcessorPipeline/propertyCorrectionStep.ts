/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ProcessorInputOutput } from './processorStep';
import * as Effect from 'effect/Effect';
import { isObject, isObjectOrArray } from 'effect/Predicate';
import type { OpenAPIV3 } from 'openapi-types';
import { childObjects } from '../documentTraversal';

const httpMethods = {
  get: true,
  put: true,
  post: true,
  delete: true,
  options: true,
  head: true,
  patch: true,
  trace: true
} satisfies Record<OpenAPIV3.HttpMethods, true>;

const isHttpMethod = (key: string): key is keyof typeof httpMethods => Object.hasOwn(httpMethods, key);

const pathDescription = 'Default description for the path.';
const operationDescription = 'Default description for the operation.';
const responseDescription = 'Default description for the response.';
const parameterDescription = 'Default description for the parameter.';
const requestBodyDescription = 'Default description for the requestBody.';
const defaultResponseContent = (): NonNullable<OpenAPIV3.ResponseObject['content']> => ({
  'application/json': { schema: { type: 'object' } }
});

const setDefaultDescription = (value: Pick<OpenAPIV3.ParameterObject, 'description'>, description: string) => {
  if (value.description) return;
  value.description = description;
};

// Preserve the defaults previously applied by the JSONPath wildcards, including on arrays and extensions.
const describeWildcardMatch = (value: unknown, description: string) => {
  if (isObjectOrArray(value) && (!('description' in value) || !value.description)) {
    Object.assign(value, { description });
  }
};

const correctWildcardResponse = (response: object) => {
  describeWildcardMatch(response, responseDescription);
  if (!('content' in response) || !response.content) Object.assign(response, { content: defaultResponseContent() });
};

const correctWildcardPathEntry = (entry: unknown) => {
  describeWildcardMatch(entry, operationDescription);
  if (!isObject(entry)) return;

  childObjects(entry.responses).forEach(correctWildcardResponse);
  childObjects(entry.parameters).forEach(parameter => describeWildcardMatch(parameter, parameterDescription));
  describeWildcardMatch(entry.requestBody, requestBodyDescription);
  delete entry.security;
};

// The previous correction also added these properties alongside $ref.
type DescribedReference = OpenAPIV3.ReferenceObject & Pick<OpenAPIV3.ParameterObject, 'description'>;
type ResponseWithDefaults = OpenAPIV3.ResponseObject | (DescribedReference & Pick<OpenAPIV3.ResponseObject, 'content'>);

const describeParameterOrBody = (
  value: OpenAPIV3.ParameterObject | OpenAPIV3.RequestBodyObject | DescribedReference | undefined,
  description: string
) => {
  if (isObject(value)) setDefaultDescription(value, description);
  else describeWildcardMatch(value, description);
};

const correctOperation = (operation: OpenAPIV3.OperationObject) => {
  setDefaultDescription(operation, operationDescription);
  Object.values(operation.responses ?? {}).forEach((response: ResponseWithDefaults) => {
    if (!isObject(response)) {
      if (isObjectOrArray(response)) correctWildcardResponse(response);
      return;
    }
    setDefaultDescription(response, responseDescription);
    if (response.content) return;
    response.content = defaultResponseContent();
  });
  const { parameters, requestBody } = operation;
  if (Array.isArray(parameters)) {
    parameters.forEach(parameter => describeParameterOrBody(parameter, parameterDescription));
  } else {
    childObjects(parameters).forEach(parameter => describeWildcardMatch(parameter, parameterDescription));
  }
  describeParameterOrBody(requestBody, requestBodyDescription);
  delete operation.security;
};

export const propertyCorrectionStep = Effect.fn('ApexOas.Process.propertyCorrection')(function* (
  input: ProcessorInputOutput
) {
  const openAPIDoc = { ...input.openAPIDoc, info: { ...input.openAPIDoc.info, version: '1.0.0' } };
  delete openAPIDoc.security;

  Object.entries(openAPIDoc.paths ?? {}).forEach(([path, pathItem]) => {
    if (!path.startsWith('/') || !isObject(pathItem)) {
      describeWildcardMatch(pathItem, pathDescription);
      childObjects(pathItem).forEach(correctWildcardPathEntry);
      return;
    }

    setDefaultDescription(pathItem, pathDescription);
    Object.entries(pathItem).forEach(([key, entry]) => {
      const operation = isHttpMethod(key) ? pathItem[key] : undefined;
      if (isObject(operation)) correctOperation(operation);
      else correctWildcardPathEntry(entry);
    });
  });
  return { ...input, openAPIDoc };
});
