/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as Effect from 'effect/Effect';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { snapshotDocument } from '../../src/documentSnapshot';
import { getLanguageModes } from '../../src/modes/languageModes';

describe('HTML Javascript Support', () => {
  const document = (version: number, script: string) =>
    TextDocument.create('test://test/test.html', 'html', version, `<html><script>${script}</script></html>`);

  it('provides completions from the embedded JavaScript', () =>
    Effect.gen(function* () {
      const modes = yield* getLanguageModes({ javascript: true });
      const doc = snapshotDocument(document(0, 'window.'));
      const position = doc.positionAt(doc.getText().indexOf('</script>'));
      const mode = yield* modes.getModeAtPosition(doc, position);
      const list = yield* mode.doComplete(doc, position);
      expect(list.items.map(item => item.label)).toContain('location');
    }).pipe(Effect.scoped, Effect.runPromise));

  it('updates TypeScript symbols after an edit and when the URI reopens with the same version', () =>
    Effect.gen(function* () {
      const modes = yield* getLanguageModes({ javascript: true });
      const mode = modes.getMode('javascript');
      const liveDocument = document(0, 'const beforeEdit = 1;');
      expect((yield* mode.findDocumentSymbols(snapshotDocument(liveDocument))).map(symbol => symbol.name)).toEqual([
        'beforeEdit'
      ]);

      TextDocument.update(liveDocument, [{ text: '<html><script>const afterEdit = 1;</script></html>' }], 1);
      const edited = snapshotDocument(liveDocument);
      expect((yield* mode.findDocumentSymbols(edited)).map(symbol => symbol.name)).toEqual(['afterEdit']);

      const pendingMode = modes.getModeAtPosition(edited, edited.positionAt(edited.getText().indexOf('const')));
      yield* modes.onDocumentRemoved(liveDocument);
      const closedMode = yield* pendingMode;
      expect((yield* closedMode.findDocumentSymbols(edited)).map(symbol => symbol.name)).toEqual(['afterEdit']);

      const reopened = snapshotDocument(document(1, 'const afterReopen = 1;'));
      expect((yield* mode.findDocumentSymbols(reopened)).map(symbol => symbol.name)).toEqual(['afterReopen']);
    }).pipe(Effect.scoped, Effect.runPromise));
});
