/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import type { FsServiceError } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
import { type TextEditor, window } from 'vscode';
import { getApexTestingRuntime } from '../services/extensionProvider';
import { CodeCoverageService, type CoverageRanges } from './codeCoverageService';
import { coveredLinesDecorationType, uncoveredLinesDecorationType } from './decorations';
import { type StatusBarToggle } from './statusBarToggle';

const setCoverageDecorators = (editor: TextEditor, ranges: CoverageRanges): void => {
  editor.setDecorations(coveredLinesDecorationType, ranges.coveredLines);
  editor.setDecorations(uncoveredLinesDecorationType, ranges.uncoveredLines);
};

const applyForEditor = Effect.fn('colorizer.applyForEditor')(function* (
  editor: TextEditor,
  statusBar: StatusBarToggle,
  showWarnings: boolean
) {
  const ranges = yield* CodeCoverageService.use(service =>
    service.applyForEditorHandled(editor.document, showWarnings)
  );
  if (statusBar.isHighlightingEnabled) {
    yield* Effect.sync(() => setCoverageDecorators(editor, ranges));
  }
});

export const watchCoverageDecorations = Effect.fn('colorizer.watchCoverageDecorations')(function* (
  statusBar: StatusBarToggle
) {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const editorService = yield* api.v2.services.EditorService;
  const coverage = yield* CodeCoverageService;
  yield* Stream.fromPubSub(editorService.pubsub).pipe(
    Stream.merge(Stream.fromPubSub(coverage.resultsWritten)),
    Stream.merge(Stream.succeed(undefined)),
    Stream.runForEach(() => {
      const editor = window.activeTextEditor;
      return editor && statusBar.isHighlightingEnabled
        ? applyForEditor(editor, statusBar, false).pipe(Effect.tapError(Effect.logWarning), Effect.ignore)
        : Effect.void;
    })
  );
});

export class CodeCoverageHandler {
  private readonly togglePermit = Semaphore.makeUnsafe(1);

  constructor(
    private readonly statusBar: StatusBarToggle,
    private readonly savePreference: (enabled: boolean) => Effect.Effect<void, FsServiceError> = () => Effect.void
  ) {}

  public toggleCoverage(): Promise<void> {
    const { statusBar, savePreference } = this;
    return getApexTestingRuntime().runPromise(
      this.togglePermit.withPermit(
        Effect.gen(function* () {
          const active = !statusBar.isHighlightingEnabled;
          yield* savePreference(active);
          yield* Effect.sync(() => statusBar.toggle(active));
          if (active) {
            const editor = window.activeTextEditor;
            if (editor) {
              yield* applyForEditor(editor, statusBar, true);
            }
          } else {
            const ranges = yield* CodeCoverageService.use(service => service.clear());
            yield* Effect.sync(() => {
              window.visibleTextEditors.forEach(editor => setCoverageDecorators(editor, ranges));
            });
          }
        })
      )
    );
  }
}
