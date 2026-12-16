/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

export { ExtensionProviderService, getServicesApi } from './extensionProvider';

export { buildAllServicesLayer, type AllServicesLayer } from './allServicesLayer';
export { getExtensionExports, ExtensionNotFoundError, ExtensionActivationError } from './extensionExports';
export { APEX_LANGUAGE_SERVER_EXTENSION_ID, getApexLanguageServerExports } from './apexLanguageServer';
export { CallableSchema } from './callableSchema';
export { ExtensionPackageJsonSchema, type ExtensionPackageJson } from './extensionPackageJson';
export { closeExtensionScope, getExtensionScope } from './extensionScope';
export type { SalesforceVSCodeServicesApiV2 } from './extensionProvider';

export { createTable } from './table';
export type { Column, Row } from './table';

export {
  code2ProtocolConverter,
  escapeMarkdownText,
  extractJson,
  getJsonCandidate,
  identifyJsonTypeInString,
  stripAnsi,
  getMessageFromError
} from './utils';

export { annotateRootSpan } from './annotateRootSpan';
export { LetterStartNamePattern, LetterStartNameSchema } from './letterStartName';
export { SalesforceIdSchema } from './salesforceId';
