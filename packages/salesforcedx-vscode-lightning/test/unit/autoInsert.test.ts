/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService, type SalesforceVSCodeServicesApi } from '@salesforce/effect-ext-utils';
import type { HtmlAutoInsertParams } from '@salesforce/salesforcedx-aura-language-server/htmlAutoInsert';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Option from 'effect/Option';
import { ChannelService } from 'salesforcedx-vscode-services/src/vscode/channelService';
import type * as VSCode from 'vscode';
import { Range, type TextDocument, type TextDocumentChangeEvent, type TextEditor, window, workspace } from 'vscode';
import { URI } from 'vscode-uri';
import { auraAutoInsertKind, auraAutoInsertOffsets, registerAuraAutoInsert } from '../../src/autoInsert';
import { runTest } from '../runTest';

vi.mock('vscode', importOriginal =>
  importOriginal<typeof VSCode>().then(original => ({
    ...original,
    TextDocumentChangeReason: { Undo: 1, Redo: 2 },
    SnippetTextEdit: {
      insert: vi.fn((position: VSCode.Position, snippet: VSCode.SnippetString) => ({
        range: { start: position, end: position },
        snippet
      }))
    },
    // The SDK API is a constructor; Vitest 5 requires a class-backed constructor mock.
    WorkspaceEdit: class {
      public set = vi.fn();
    }
  }))
);
const forked = vi.hoisted(() => ({ fibers: [] as Fiber.RuntimeFiber<Fiber.RuntimeFiber<void>>[] }));
vi.mock('../../src/services/extensionProvider', () => ({
  getRuntime: () => ({
    runFork: (program: Effect.Effect<Fiber.RuntimeFiber<void>>) => {
      const fiber = Effect.runFork(program);
      forked.fibers.push(fiber);
      return fiber;
    }
  })
}));

const change = (text: string, rangeLength = 0) => ({ text, rangeLength, rangeOffset: 4, range: new Range(0, 4, 0, 4) });

describe('Aura native HTML auto-insertion', () => {
  afterEach(() => vi.useRealTimers());

  it('maps original offsets through preceding insertions and deletions on the same line', () => {
    expect(
      auraAutoInsertOffsets(
        {
          reason: undefined,
          contentChanges: [
            { ...change('>'), rangeOffset: 10 },
            { ...change('', 2), rangeOffset: 0 },
            { ...change('>'), rangeOffset: 4 }
          ]
        },
        { autoClosingTags: true, autoCreateQuotes: true }
      )
    ).toEqual([
      { kind: 'autoClose', offset: 10 },
      { kind: 'autoClose', offset: 3 }
    ]);
  });

  it.each([
    { name: 'two closing tags', before: '<div|\n<div|', typed: '>', snippets: ['$0</div>', '$0</div>'], moved: false },
    {
      name: 'two attribute quotes',
      before: '<div title|\n<div title|',
      typed: '=',
      snippets: ['"$1"', '"$1"'],
      moved: false
    },
    {
      name: 'different closing tags',
      before: '<div|\n<span|',
      typed: '>',
      snippets: ['$0</div>', '$0</span>'],
      moved: false
    },
    {
      name: 'same-line offset shifts',
      before: '<div| <span|',
      typed: '>',
      snippets: ['$0</div>', '$0</span>'],
      moved: false
    },
    {
      name: 'one cursor moved during requests',
      before: '<div|\n<span|',
      typed: '>',
      snippets: ['$0</div>', '$0</span>'],
      moved: true
    }
  ])('handles multiple typing contexts: $name', ({ before, typed, snippets, moved }) =>
    runTest(
      Effect.gen(function* () {
        vi.useFakeTimers();
        const offsets = [before.indexOf('|'), before.lastIndexOf('|') - 1];
        const original = before.replaceAll('|', '');
        const contents = offsets
          .toReversed()
          .reduce((text, offset) => `${text.slice(0, offset)}${typed}${text.slice(offset)}`, original);
        const positionAt = (offset: number) => {
          const lines = contents.slice(0, offset).split('\n');
          const line = lines.length - 1;
          const character = lines.at(-1)!.length;
          return {
            line,
            character,
            isEqual: (other: Pick<VSCode.Position, 'line' | 'character'>) =>
              line === other.line && character === other.character
          };
        };
        const positions = offsets.map((offset, index) => positionAt(offset + index + 1));
        const document = {
          languageId: 'aura',
          uri: URI.parse('memfs://org/Demo.cmp'),
          version: 1,
          isClosed: false,
          positionAt
        };
        const insertSnippet = vi.fn((_snippet: VSCode.SnippetString, _positions: readonly VSCode.Position[]) =>
          Promise.resolve(true)
        );
        const applyEdit = vi.fn((_edit: VSCode.WorkspaceEdit) => Promise.resolve(true));
        const editor = { document, insertSnippet, selections: positions.map(active => ({ isEmpty: true, active })) };
        Object.defineProperty(window, 'activeTextEditor', {
          value: editor as unknown as TextEditor,
          configurable: true
        });
        Object.defineProperty(workspace, 'onDidChangeTextDocument', {
          value: vi.fn(() => ({ dispose: vi.fn() })),
          configurable: true
        });
        Object.defineProperty(workspace, 'getConfiguration', {
          value: vi.fn(() => ({ get: () => true })),
          configurable: true
        });
        Object.defineProperty(workspace, 'applyEdit', { value: applyEdit, configurable: true });
        const sendRequest = vi.fn((_request: unknown, params: HtmlAutoInsertParams) =>
          Promise.resolve().then(() => {
            if (moved)
              editor.selections = [
                { isEmpty: true, active: positions[0] },
                { isEmpty: true, active: positionAt(0) }
              ];
            return snippets[positions.findIndex(position => position.isEqual(params.position))];
          })
        );
        const api = { services: { ChannelService } } as unknown as SalesforceVSCodeServicesApi;
        const appendToChannel = vi.fn(() => Effect.void);
        yield* registerAuraAutoInsert({ sendRequest } as unknown as Parameters<typeof registerAuraAutoInsert>[0]).pipe(
          Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(api) }),
          Effect.provideService(ChannelService, new ChannelService({ appendToChannel } as unknown as ChannelService))
        );
        vi.mocked(workspace.onDidChangeTextDocument).mock.calls[0][0]({
          document: document as unknown as TextDocument,
          reason: undefined,
          contentChanges: offsets.toReversed().map(rangeOffset => ({ ...change(typed), rangeOffset }))
        });
        yield* Effect.promise(() => vi.advanceTimersByTimeAsync(100));
        yield* Fiber.join(yield* Fiber.join(forked.fibers.at(-1)!));
        expect(appendToChannel).not.toHaveBeenCalled();
        expect(sendRequest).toHaveBeenCalledTimes(2);
        expect(sendRequest.mock.calls.map(([, params]) => params)).toEqual(
          expect.arrayContaining(
            positions.map(position => ({
              kind: typed === '=' ? 'autoQuote' : 'autoClose',
              textDocument: { uri: document.uri.toString() },
              position: { line: position.line, character: position.character }
            }))
          )
        );
        if (moved || snippets[0] === snippets[1]) {
          expect(insertSnippet).toHaveBeenCalledWith(
            expect.objectContaining({ value: snippets[0] }),
            moved ? [positions[0]] : positions
          );
          expect(applyEdit).not.toHaveBeenCalled();
        } else {
          expect(insertSnippet).not.toHaveBeenCalled();
          expect(applyEdit).toHaveBeenCalledOnce();
          const edit = applyEdit.mock.calls[0][0];
          expect(vi.mocked(edit.set)).toHaveBeenCalledWith(
            document.uri,
            expect.arrayContaining(
              positions.map((position, index) => ({
                range: {
                  start: expect.objectContaining({ line: position.line, character: position.character }),
                  end: expect.objectContaining({ line: position.line, character: position.character })
                },
                snippet: expect.objectContaining({ value: snippets[index] })
              }))
            )
          );
        }
      })
    )
  );

  it.each([
    { text: '>', autoClosingTags: true, autoCreateQuotes: true, expected: 'autoClose' },
    { text: '/', autoClosingTags: true, autoCreateQuotes: true, expected: 'autoClose' },
    { text: '=', autoClosingTags: true, autoCreateQuotes: true, expected: 'autoQuote' },
    { text: '>', autoClosingTags: false, autoCreateQuotes: true, expected: undefined },
    { text: '=', autoClosingTags: true, autoCreateQuotes: false, expected: undefined },
    { text: '<div>\n', autoClosingTags: true, autoCreateQuotes: true, expected: undefined },
    { text: 'ordinary text', autoClosingTags: true, autoCreateQuotes: true, expected: undefined }
  ])('respects typing and HTML options: $text / $expected', ({ text, expected, ...options }) => {
    expect(
      Option.getOrUndefined(auraAutoInsertKind({ reason: undefined, contentChanges: [change(text)] }, options))
    ).toBe(expected);
  });

  it.each([1, 2])('does not insert for undo/redo (%s)', reason => {
    expect(
      auraAutoInsertKind({ reason, contentChanges: [change('>')] }, { autoClosingTags: true, autoCreateQuotes: true })
        ._tag
    ).toBe('None');
  });

  it.each([true, false])('rejects replaced text and empty changes (%s)', replacement => {
    expect(
      auraAutoInsertKind(
        { reason: undefined, contentChanges: replacement ? [change('>', 1)] : [] },
        { autoClosingTags: true, autoCreateQuotes: true }
      )._tag
    ).toBe('None');
  });

  it.each([
    { stale: false, caretMoved: false, selectionEmpty: true },
    { stale: true, caretMoved: false, selectionEmpty: true },
    { stale: false, caretMoved: true, selectionEmpty: true },
    { stale: false, caretMoved: false, selectionEmpty: false }
  ])(
    'inserts only at the unchanged empty trigger selection ($stale/$caretMoved/$selectionEmpty)',
    ({ stale, caretMoved, selectionEmpty }) =>
      runTest(
        Effect.gen(function* () {
          vi.useFakeTimers();
          const document = {
            languageId: 'aura',
            uri: URI.parse('memfs://org/Demo.cmp'),
            version: 1,
            isClosed: false,
            positionAt: (offset: number) => ({ line: 0, character: offset })
          };
          const insertSnippet = vi.fn(() => Promise.resolve(true));
          const subscriptionDisposed = vi.fn();
          const typedPosition = { isEqual: () => !caretMoved };
          const editor = {
            document,
            insertSnippet,
            selections: [
              { isEmpty: selectionEmpty, active: typedPosition },
              { isEmpty: true, active: { isEqual: () => false } },
              { isEmpty: false, active: { isEqual: () => true } }
            ]
          };
          Object.defineProperty(window, 'activeTextEditor', {
            value: editor as unknown as TextEditor,
            configurable: true
          });
          Object.defineProperty(workspace, 'onDidChangeTextDocument', {
            value: vi.fn(() => ({ dispose: subscriptionDisposed })),
            configurable: true
          });
          Object.defineProperty(workspace, 'getConfiguration', {
            value: vi.fn(() => ({ get: () => true })),
            configurable: true
          });
          const sendRequest = vi.fn(() => {
            if (stale) document.version += 1;
            return Promise.resolve('$0</div>');
          });
          const client = { sendRequest } as unknown as Parameters<typeof registerAuraAutoInsert>[0];
          const api = { services: { ChannelService } } as unknown as SalesforceVSCodeServicesApi;
          yield* registerAuraAutoInsert(client).pipe(
            Effect.provideService(ExtensionProviderService, { getServicesApi: Effect.succeed(api) }),
            Effect.provideService(
              ChannelService,
              new ChannelService({ appendToChannel: () => Effect.void } as unknown as ChannelService)
            )
          );
          vi.mocked(workspace.onDidChangeTextDocument).mock.calls[0][0]({
            document: document as unknown as TextDocument,
            contentChanges: [change('>')],
            reason: undefined
          } as TextDocumentChangeEvent);
          yield* Effect.promise(() => vi.advanceTimersByTimeAsync(100));
          expect(sendRequest).toHaveBeenCalledWith(expect.objectContaining({ method: 'html/autoInsert' }), {
            kind: 'autoClose',
            textDocument: { uri: 'memfs://org/Demo.cmp' },
            position: { line: 0, character: 5 }
          });
          expect(insertSnippet).toHaveBeenCalledTimes(stale || caretMoved || !selectionEmpty ? 0 : 1);
          if (!stale && !caretMoved && selectionEmpty)
            expect(insertSnippet).toHaveBeenCalledWith(expect.anything(), [typedPosition]);
          expect(subscriptionDisposed).not.toHaveBeenCalled();
          return subscriptionDisposed;
        })
      ).then(subscriptionDisposed => expect(subscriptionDisposed).toHaveBeenCalledOnce())
  );
});
