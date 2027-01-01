/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { it } from '@effect/vitest';
import { EditorService, NoActiveEditorError } from '@salesforce/vscode-services/v2';
import * as Cause from 'effect/Cause';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as Scope from 'effect/Scope';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { EditorServiceLayer } from '../../../src/vscode/editorService.js';

const originalEditor = Object.getOwnPropertyDescriptor(vscode.window, 'activeTextEditor');
const listeners = new Set<(editor: vscode.TextEditor | undefined) => void>();
const disposed = vi.fn();
const showEditor = (isEmpty: boolean) => {
  const editor = {
    document: {
      uri: URI.file('/project/classes/Example.cls'),
      getText: vi.fn((selection?: vscode.Range) => (selection ? 'selected text' : 'full document'))
    },
    selection: { isEmpty, start: { line: 7, character: 12 } }
  };
  Object.defineProperty(vscode.window, 'activeTextEditor', { configurable: true, value: editor });
  return editor;
};

beforeEach(() => {
  listeners.clear();
  disposed.mockClear();
  Object.defineProperty(vscode.window, 'activeTextEditor', { configurable: true, value: undefined });
  vi.mocked(vscode.window.onDidChangeActiveTextEditor).mockImplementation(listener => {
    listeners.add(listener);
    return {
      dispose: () => {
        listeners.delete(listener);
        disposed();
      }
    };
  });
});
afterEach(() => {
  if (originalEditor) Object.defineProperty(vscode.window, 'activeTextEditor', originalEditor);
  else Reflect.deleteProperty(vscode.window, 'activeTextEditor');
});

it.layer(EditorServiceLayer, { buildPerTest: true })(effectTest => {
  effectTest.effect('retains the cursor position for an empty selection', ({ expect }) =>
    Effect.gen(function* () {
      const editor = showEditor(true);
      const service = yield* EditorService;
      expect(yield* service.getActiveEditorContext(true)).toEqual({
        text: 'full document',
        documentUri: editor.document.uri,
        selectionStart: { line: 7, character: 12 },
        selectionRange: undefined
      });
    })
  );

  effectTest.effect('uses selected text only when requested and retains document identity', ({ expect }) =>
    Effect.gen(function* () {
      const editor = showEditor(false);
      const service = yield* EditorService;
      expect(yield* service.getActiveEditorUri()).toBe(editor.document.uri);
      expect(yield* service.getActiveEditorText(true)).toBe('selected text');
      expect(yield* service.getActiveEditorText(false)).toBe('full document');
      expect(yield* service.getActiveEditorContext(true)).toEqual({
        text: 'selected text',
        documentUri: editor.document.uri,
        selectionStart: { line: 7, character: 12 },
        selectionRange: { startLine: 7, startCharacter: 12 }
      });
      expect(yield* service.getActiveEditorContext(false)).toEqual({
        text: 'full document',
        documentUri: editor.document.uri,
        selectionStart: undefined,
        selectionRange: undefined
      });
    })
  );

  effectTest.effect('keeps all missing-editor operations typed', ({ expect }) =>
    Effect.gen(function* () {
      const service = yield* EditorService;
      const errors = yield* Effect.all([
        service.getActiveEditorUri().pipe(Effect.flip),
        service.getActiveEditorText(true).pipe(Effect.flip),
        service.getActiveEditorContext(true).pipe(Effect.flip)
      ]);
      errors.forEach(error => expect(error).toBeInstanceOf(NoActiveEditorError));
    })
  );
});

it.effect('shares one listener, preserves event order and closes its publisher on repeated disposal', ({ expect }) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(
      yield* Layer.buildWithScope(Layer.mergeAll(EditorServiceLayer, EditorServiceLayer), scope),
      EditorService
    );
    const registered = [...listeners];
    expect(listeners.size).toBe(1);
    const subscription = yield* PubSub.subscribe(service.pubsub);
    const editor = showEditor(true);
    listeners.forEach(listener => listener(vscode.window.activeTextEditor));
    Object.defineProperty(vscode.window, 'activeTextEditor', { configurable: true, value: undefined });
    listeners.forEach(listener => listener(undefined));
    expect((yield* PubSub.take(subscription))?.document.uri).toBe(editor.document.uri);
    expect(yield* PubSub.take(subscription)).toBeUndefined();
    yield* Scope.close(scope, Exit.void);
    yield* Scope.close(scope, Exit.void);
    expect(listeners.size).toBe(0);
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(yield* PubSub.isShutdown(service.pubsub)).toBe(true);
    registered.forEach(listener => expect(() => listener(undefined)).not.toThrow());
  })
);

it.effect('interrupts a waiting consumer when the owning editor publisher closes', ({ expect }) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(EditorServiceLayer, scope), EditorService);
    const ready = yield* Deferred.make<void>();
    const waiting = yield* Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(service.pubsub);
      yield* Deferred.succeed(ready, undefined);
      return yield* PubSub.take(subscription);
    }).pipe(Effect.scoped, Effect.forkScoped);
    yield* Deferred.await(ready);
    yield* Scope.close(scope, Exit.void);
    const exit = yield* Fiber.await(waiting);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) expect(Cause.hasInterrupts(exit.cause)).toBe(true);
  })
);

it.effect('does not replay an event to a subscriber created after the VS Code callback returned', ({ expect }) =>
  Effect.gen(function* () {
    const service = yield* EditorService;
    showEditor(true);
    listeners.forEach(listener => listener(vscode.window.activeTextEditor));
    const subscription = yield* PubSub.subscribe(service.pubsub);
    const second = showEditor(false);
    listeners.forEach(listener => listener(vscode.window.activeTextEditor));
    expect((yield* PubSub.take(subscription))?.document.uri).toBe(second.document.uri);
  }).pipe(Effect.provide(EditorServiceLayer))
);

it.effect('retains listener disposal defects while still shutting down its publisher', ({ expect }) =>
  Effect.gen(function* () {
    const defect = new Error('Editor listener disposal failed');
    vi.mocked(vscode.window.onDidChangeActiveTextEditor).mockReturnValue({
      dispose: () => {
        throw defect;
      }
    });
    const scope = yield* Scope.fork(yield* Effect.scope);
    const service = Context.get(yield* Layer.buildWithScope(EditorServiceLayer, scope), EditorService);
    const exit = yield* Scope.close(scope, Exit.void).pipe(Effect.exit);
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit))
      expect(exit.cause.reasons).toContainEqual(expect.objectContaining({ _tag: 'Die', defect }));
    expect(yield* PubSub.isShutdown(service.pubsub)).toBe(true);
  })
);
