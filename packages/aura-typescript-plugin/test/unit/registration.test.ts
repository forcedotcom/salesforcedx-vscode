/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import ts from 'typescript/lib/tsserverlibrary.js';
import * as Effect from 'effect/Effect';
import { containsVirtualFileMarker } from '../../src/createAuraVirtualFile.js';
import { completion, controllerFile, controllerText, helperFile, makeSession } from '../sessionHarness.js';

describe('real tsserver virtual-file registration and privacy', () => {
  it('keeps virtual files after asynchronous diagnostic delivery', () =>
    Effect.gen(function* () {
      const session = yield* Effect.acquireRelease(
        Effect.sync(() => makeSession({ canUseEvents: true })),
        current => Effect.sync(() => current.close())
      );
      session.request('geterr', { files: [controllerFile], delay: 0 });
      yield* Effect.sleep('200 millis');
      expect(completion(session, controllerFile, controllerText, 'alias.')?.entries).toContainEqual(
        expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
      );
    }).pipe(Effect.scoped, Effect.runPromise));
  it('keeps virtual files after protocol diagnostics and member requests', () => {
    const session = makeSession();
    const prefix = controllerText.slice(0, controllerText.indexOf('alias.') + 'alias.'.length).split('\n');
    const args = { file: controllerFile, line: prefix.length, offset: prefix.at(-1)!.length + 1 };
    Array.from({ length: 5 }).forEach(() => {
      session.request('syntacticDiagnosticsSync', { file: controllerFile });
      session.request('semanticDiagnosticsSync', { file: controllerFile });
      expect(session.request('completionInfo', args)).toEqual(
        expect.objectContaining({
          entries: expect.arrayContaining([expect.objectContaining({ name: 'getGlobalId', kind: 'method' })])
        })
      );
      session.request('quickinfo', args);
      session.request('definitionAndBoundSpan', args);
      session.request('signatureHelp', args);
    });
    session.close();
  });
  it.each([true, false])('preserves originals and hides registered virtual files (configured=%s)', configured => {
    const session = makeSession({ configured });
    expect(session.project.getRootFiles(), session.logs.join('\n')).toContain(controllerFile);
    const program = session.service.getProgram();
    expect(program?.getSourceFile(controllerFile)?.text).toBe(controllerText);
    expect(program?.getSourceFiles().some(file => containsVirtualFileMarker(file.fileName))).toBe(true);
    expect(completion(session, controllerFile, controllerText, 'alias.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
    );
    expect(session.request('projectInfo', { file: controllerFile, needFileNameList: true })).toBeDefined();
    expect(
      JSON.stringify(session.request('projectInfo', { file: controllerFile, needFileNameList: true }))
    ).not.toContain('.__aura_typescript_');
    expect(session.project.getScriptSnapshot(controllerFile)?.getText(0, controllerText.length)).toBe(controllerText);
    expect(session.writes).toEqual([]);
    session.close();
  });

  it.each([true, false])('invalidates a program warmed before plugin create (configured=%s)', configured => {
    const session = makeSession({ configured, late: true });
    expect(
      session.service
        .getProgram()
        ?.getSourceFiles()
        .some(file => containsVirtualFileMarker(file.fileName))
    ).toBe(false);
    expect(
      completion(session, controllerFile, controllerText, 'alias.')?.entries.some(
        entry => entry.name === 'getGlobalId' && entry.kind === ts.ScriptElementKind.memberFunctionElement
      )
    ).not.toBe(true);
    session.load();
    expect(session.project.getScriptFileNames().some(containsVirtualFileMarker)).toBe(true);
    expect(
      session.service
        .getProgram()
        ?.getSourceFiles()
        .some(file => containsVirtualFileMarker(file.fileName)),
      session.logs.slice(-8).join('\n')
    ).toBe(true);
    expect(completion(session, controllerFile, controllerText, 'alias.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
    );
    expect(session.service.getProgram()?.getSourceFile(controllerFile)?.text).toBe(controllerText);
    session.close();
  });

  it('never emits virtual files through compile-on-save', () => {
    const session = makeSession();
    completion(session, controllerFile, controllerText, 'alias.');
    const affected = session.request('compileOnSaveAffectedFileList', { file: helperFile });
    expect(JSON.stringify(affected)).not.toContain('.__aura_typescript_');
    session.request('compileOnSaveEmitFile', { file: controllerFile, forced: true });
    expect(session.writes.length).toBeGreaterThan(0);
    expect(
      session.writes.every(write => !containsVirtualFileMarker(write.file) && !containsVirtualFileMarker(write.text))
    ).toBe(true);
    session.close();
  });
});
