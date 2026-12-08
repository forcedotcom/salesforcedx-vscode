/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { getApexLanguageServerExports } from '@salesforce/effect-ext-utils';
import * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import * as vscode from 'vscode';
import type { DocumentSymbol, SymbolInformation } from 'vscode-languageserver-protocol';
import { URI } from 'vscode-uri';
import { ApexExtensionUnavailable, ApexLspRequestFailed } from '../errors';
import { analyzeApexSource, type OasSourceToken } from '../oas/apexSourceMetadata';
import { resolveSourceText } from '../oas/sourceTextResolver';

type ApexLanguageServerClient = {
  readonly semanticTokens: (params: {
    readonly textDocument: { readonly uri: string };
  }) => Promise<readonly OasSourceToken[] | undefined>;
  readonly documentSymbol: (params: {
    readonly textDocument: { readonly uri: string };
  }) => Promise<readonly DocumentSymbol[] | readonly SymbolInformation[] | undefined>;
};

const ApexLanguageServerApiSchema = Schema.Struct({
  client: Schema.declare<ApexLanguageServerClient>(
    (value): value is ApexLanguageServerClient =>
      typeof value === 'object' &&
      value !== null &&
      'semanticTokens' in value &&
      typeof value.semanticTokens === 'function' &&
      'documentSymbol' in value &&
      typeof value.documentSymbol === 'function',
    { identifier: 'ApexLanguageServerOasClient' }
  )
});

const getApexClient = Effect.fn('ApexOas.Lsp.getApexClient')(function* () {
  const api = yield* getApexLanguageServerExports(ApexLanguageServerApiSchema).pipe(
    Effect.catchTags({
      ExtensionNotFoundError: () =>
        Effect.fail(new ApexExtensionUnavailable({ message: 'Apex Language Server extension is not installed' })),
      ExtensionActivationError: error =>
        Effect.fail(
          new ApexExtensionUnavailable({
            message: `Failed to activate Apex Language Server extension: ${error.message}`
          })
        )
    })
  );
  return api.client;
});

const isDocumentSymbol = (symbol: DocumentSymbol | SymbolInformation): symbol is DocumentSymbol =>
  'selectionRange' in symbol;

const analyze = Effect.fn('ApexOas.Lsp.analyze')(function* (resourceUri: URI) {
  const client = yield* getApexClient();
  yield* Effect.tryPromise({
    try: () => vscode.workspace.openTextDocument(URI.parse(resourceUri.toString())),
    catch: cause => new ApexLspRequestFailed({ message: `Failed to open Apex document: ${String(cause)}`, cause })
  });
  const text = yield* resolveSourceText(resourceUri, vscode.workspace.textDocuments, path =>
    Effect.tryPromise({
      try: () => vscode.workspace.fs.readFile(URI.parse(path)).then(bytes => new TextDecoder().decode(bytes)),
      catch: cause => new ApexLspRequestFailed({ message: `Failed to read Apex document: ${String(cause)}`, cause })
    })
  );
  const params = { textDocument: { uri: resourceUri.toString() } };
  const [tokens, symbols] = yield* Effect.all([
    Effect.tryPromise({
      try: () => client.semanticTokens(params),
      catch: cause => new ApexLspRequestFailed({ message: `semantic tokens request failed: ${String(cause)}`, cause })
    }),
    Effect.tryPromise({
      try: () => client.documentSymbol(params),
      catch: cause => new ApexLspRequestFailed({ message: `document symbol request failed: ${String(cause)}`, cause })
    })
  ]).pipe(
    Effect.retry({
      schedule: Schedule.spaced(Duration.millis(100)),
      times: 30,
      while: error => error.message.includes('No document state is available')
    })
  );
  if (!tokens)
    return yield* new ApexLspRequestFailed({ message: 'Apex Language Server did not provide semantic tokens' });
  if (!symbols?.every(isDocumentSymbol))
    return yield* new ApexLspRequestFailed({
      message: 'Apex Language Server did not provide hierarchical document symbols'
    });
  const source = analyzeApexSource(resourceUri, text, tokens, symbols);
  return source ?? (yield* new ApexLspRequestFailed({ message: 'No Apex class declaration found in document' }));
});

export class ApexMetadataService extends Context.Service<ApexMetadataService, { readonly analyze: typeof analyze }>()(
  'ApexOas/ApexMetadataService'
) {
  public static readonly layer = Layer.succeed(ApexMetadataService, { analyze });
}
