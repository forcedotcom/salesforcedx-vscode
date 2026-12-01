/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { createLanguageClient } from './languageClient';
import { code2ProtocolConverter, ExtensionProviderService } from '@salesforce/effect-ext-utils';
import {
  HTML_AUTO_INSERT_REQUEST,
  type HtmlAutoInsertParams
} from '@salesforce/salesforcedx-aura-language-server/htmlAutoInsert';
import * as Arr from 'effect/Array';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import {
  SnippetTextEdit,
  SnippetString,
  TextDocumentChangeReason,
  type TextDocumentChangeEvent,
  window,
  workspace,
  WorkspaceEdit
} from 'vscode';
import { RequestType } from 'vscode-languageserver-protocol/browser';
import { getRuntime } from './services/extensionProvider';

// VS Code HTML's custom request, not a standard LSP method. The Aura server delegates to the native HTML service.
const autoInsertRequest = new RequestType<HtmlAutoInsertParams, string | null, never>(HTML_AUTO_INSERT_REQUEST);

export const auraAutoInsertKind = (
  event: Pick<TextDocumentChangeEvent, 'reason' | 'contentChanges'>,
  options: { autoClosingTags: boolean; autoCreateQuotes: boolean }
): Option.Option<HtmlAutoInsertParams['kind']> => {
  if (event.reason === TextDocumentChangeReason.Undo || event.reason === TextDocumentChangeReason.Redo)
    return Option.none();
  const change = event.contentChanges.at(-1);
  if (isUndefined(change) || change.rangeLength !== 0 || change.text.includes('\n')) return Option.none();
  const last = change.text.at(-1);
  if (options.autoCreateQuotes && last === '=') return Option.some('autoQuote');
  return options.autoClosingTags && (last === '>' || last === '/') ? Option.some('autoClose') : Option.none();
};

/** Change offsets refer to the old document; account for every preceding edit in the typing batch. */
export const auraAutoInsertOffsets = (
  event: Pick<TextDocumentChangeEvent, 'reason' | 'contentChanges'>,
  options: Parameters<typeof auraAutoInsertKind>[1]
) => [
  ...new Map(
    event.contentChanges.flatMap(change =>
      Option.match(auraAutoInsertKind({ reason: event.reason, contentChanges: [change] }, options), {
        onNone: () => [],
        onSome: kind => {
          const offset =
            change.rangeOffset +
            change.text.length +
            event.contentChanges
              .filter(other => other.rangeOffset < change.rangeOffset)
              .reduce((delta, other) => delta + other.text.length - other.rangeLength, 0);
          return [[`${kind}:${offset}`, { kind, offset }] as const];
        }
      })
    )
  ).values()
];

/** Aura deliberately does not register as an HTML participant: that would restore the unwanted built-in CSS diagnostics. */
export const registerAuraAutoInsert = Effect.fn('aura:registerAutoInsert')(function* (
  client: Pick<Effect.Effect.Success<ReturnType<typeof createLanguageClient>>, 'sendRequest'>
) {
  const scope = yield* Effect.scope;
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const channel = yield* api.services.ChannelService;
  const insert = Effect.fn('aura:autoInsert')(function* (event: TextDocumentChangeEvent, version: number) {
    const document = event.document;
    const editor = window.activeTextEditor;
    if (document.languageId !== 'aura' || isUndefined(editor) || document !== editor.document) return;
    const configuration = workspace.getConfiguration('html', document.uri);
    const requests = auraAutoInsertOffsets(event, {
      autoClosingTags: configuration.get<boolean>('autoClosingTags', true),
      autoCreateQuotes: configuration.get<boolean>('autoCreateQuotes', true)
    }).map(request => ({ ...request, position: document.positionAt(request.offset) }));
    if (requests.length === 0) return;
    // Match the HTML client: let typing/selection updates settle before requesting an insertion.
    yield* Effect.sleep(Duration.millis(100));
    if (document.isClosed || document.version !== version || window.activeTextEditor !== editor) return;
    const insertions = yield* Effect.forEach(
      requests,
      request =>
        Effect.tryPromise(() =>
          client.sendRequest(autoInsertRequest, {
            kind: request.kind,
            textDocument: { uri: code2ProtocolConverter(document.uri) },
            position: { line: request.position.line, character: request.position.character }
          })
        ).pipe(
          Effect.map(text =>
            Option.fromNullable(text).pipe(
              Option.filter(value => value.length > 0),
              Option.map(value => ({ ...request, text: value }))
            )
          )
        ),
      { concurrency: 'unbounded' }
    );
    if (
      window.activeTextEditor !== editor ||
      editor.document !== document ||
      document.version !== version ||
      document.isClosed
    )
      return;
    // Settings can change while the server computes the insertion.
    const currentConfiguration = workspace.getConfiguration('html', document.uri);
    const eligible = Arr.getSomes(insertions).filter(
      insertion =>
        currentConfiguration.get<boolean>(
          insertion.kind === 'autoClose' ? 'autoClosingTags' : 'autoCreateQuotes',
          true
        ) && editor.selections.some(selection => selection.isEmpty && selection.active.isEqual(insertion.position))
    );
    const first = eligible.at(0);
    if (isUndefined(first)) return;
    if (eligible.every(insertion => insertion.text === first.text)) {
      yield* Effect.tryPromise(() =>
        editor.insertSnippet(
          new SnippetString(first.text),
          editor.selections
            .filter(
              selection => selection.isEmpty && eligible.some(insertion => selection.active.isEqual(insertion.position))
            )
            .map(selection => selection.active)
        )
      );
      return;
    }
    // Stable VS Code SnippetTextEdit preserves heterogeneous snippets/tabstops in one atomic workspace edit.
    const edit = new WorkspaceEdit();
    edit.set(
      document.uri,
      eligible.map(insertion => SnippetTextEdit.insert(insertion.position, new SnippetString(insertion.text)))
    );
    yield* Effect.tryPromise(() => workspace.applyEdit(edit));
  });
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      workspace.onDidChangeTextDocument(event =>
        getRuntime().runFork(
          insert(event, event.document.version).pipe(
            Effect.tapError(error => channel.appendToChannel(`Aura HTML auto-insertion failed: ${String(error)}`)),
            Effect.ignore,
            Effect.forkIn(scope)
          )
        )
      )
    ),
    subscription => Effect.sync(() => subscription.dispose())
  );
});
