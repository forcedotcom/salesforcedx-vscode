/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { code2ProtocolConverter } from '@salesforce/effect-ext-utils';
import type { WorkspaceType } from '@salesforce/salesforcedx-lightning-lsp-common';
import type { DocumentSelector } from 'vscode-languageclient';
import { URI } from 'vscode-uri';

/** Languages supported by the LWC language server. */
const LWC_DOCUMENT_SELECTOR_LANGUAGES = ['html', 'aura', 'javascript', 'typescript', 'json', 'xml'] as const;

const protocol2CodeConverter = (value: string) => URI.parse(value);

/** Build document selector for the given schemes (e.g. ['file'] for node, or ['file', 'memfs'] for web). */
export const buildDocumentSelector = (schemes: string[]): DocumentSelector =>
  schemes.flatMap(scheme => LWC_DOCUMENT_SELECTOR_LANGUAGES.map(language => ({ language, scheme })));

const sharedUriConverters = {
  code2Protocol: code2ProtocolConverter,
  protocol2Code: protocol2CodeConverter
};

export type LwcInitializationOptions = {
  workspaceType: WorkspaceType;
  /** URI of the extension's sfdx typings directory. The server reads lds.d.ts and messageservice.d.ts from here. */
  sfdxTypingsDir: string;
};

/** Shared language client options. Override documentSelector (and add outputChannel etc.) in node/web. */
export const getBaseClientOptions = (initializationOptions: LwcInitializationOptions) => ({
  initializationOptions,
  uriConverters: sharedUriConverters
});
