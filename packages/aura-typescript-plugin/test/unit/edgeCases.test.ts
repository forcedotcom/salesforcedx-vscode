/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import ts from 'typescript/lib/tsserverlibrary.js';
import {
  completion,
  controllerFile,
  controllerText,
  display,
  helperFile,
  helperText,
  makeSession
} from '../sessionHarness.js';

describe('Aura gates and changing projects', () => {
  it.each([
    { enable: false },
    { roots: ['/workspace/aura2'] },
    { declarationsPath: '/missing.d.ts' },
    { activationMode: 'off' },
    { activationMode: 'invalid' },
    { roots: [''] }
  ])('fails closed for %o', config => {
    const session = makeSession({ config });
    expect(
      completion(session, controllerFile, controllerText, 'alias.')?.entries.some(
        entry => entry.name === 'getGlobalId' && entry.kind === ts.ScriptElementKind.memberFunctionElement
      )
    ).not.toBe(true);
    expect(session.service.getProgram()?.getSourceFile(controllerFile)?.text).toBe(controllerText);
    session.close();
  });

  it('honors configured-only activation for inferred projects', () => {
    const session = makeSession({ configured: false, config: { activationMode: 'configured' } });
    expect(
      completion(session, controllerFile, controllerText, 'alias.')?.entries.some(
        entry => entry.name === 'getGlobalId' && entry.kind === ts.ScriptElementKind.memberFunctionElement
      )
    ).not.toBe(true);
    session.close();
  });

  it.each([
    '({ run: function(component) { component.',
    'notAnObject();',
    'const ordinary = 1;\n({ run: function(component) { component.getGlobalId(); } });'
  ])('does not corrupt malformed or non-Aura ASTs: %s', text => {
    const off = makeSession({ enabled: false, files: new Map([[controllerFile, text]]) });
    const on = makeSession({ files: new Map([[controllerFile, text]]) });
    expect(
      on.service
        .getSyntacticDiagnostics(controllerFile)
        .map(diagnostic => [diagnostic.code, diagnostic.start, diagnostic.length])
    ).toEqual(
      off.service
        .getSyntacticDiagnostics(controllerFile)
        .map(diagnostic => [diagnostic.code, diagnostic.start, diagnostic.length])
    );
    expect(() => completion(on, controllerFile, text, 'component.')).not.toThrow();
    expect(on.service.getProgram()?.getSourceFile(controllerFile)?.text).toBe(text);
    [off, on].forEach(session => session.close());
  });

  it('flows framework aliases/chains and helper return inference', () => {
    const text =
      "({ run: function(cmp, evt, tools) { const framework = $A; const eventAlias = framework.get('e.c:ready'); eventAlias.fire(); const result = tools.save(3); result.toUpperCase(); cmp.getEvent('ready').fire(); } });";
    const session = makeSession({ files: new Map([[controllerFile, text]]) });
    expect(
      display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('eventAlias.fire') + 2))
    ).toContain('Aura.Event');
    expect(
      display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('result.toUpperCase') + 2))
    ).toContain('string');
    expect(
      session.service.getSignatureHelpItems(controllerFile, text.indexOf("getEvent('") + 'getEvent('.length, undefined)
        ?.items[0]?.parameters
    ).toHaveLength(1);
    session.close();
  });

  it('drops a deleted unopened sibling and does not reuse stale symbols', () => {
    const session = makeSession();
    expect(completion(session, controllerFile, controllerText, 'helper.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'save' })
    );
    session.removeFile(helperFile);
    expect(
      completion(session, controllerFile, controllerText, 'helper.')?.entries.some(
        entry => entry.name === 'save' && entry.kind !== ts.ScriptElementKind.warning
      )
    ).not.toBe(true);
    session.close();
  });

  it('restores disk text when an unsaved sibling is closed and reopened', () => {
    const session = makeSession();
    session.open(helperFile);
    session.change(helperFile, helperText, '({ newer: function() { return 42; } });');
    expect(completion(session, controllerFile, controllerText, 'helper.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'newer' })
    );
    session.request('close', { file: helperFile });
    session.open(helperFile);
    expect(completion(session, controllerFile, controllerText, 'helper.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'save' })
    );
    expect(session.service.getProgram()?.getSourceFile(helperFile)?.text).toBe(helperText);
    session.close();
  });

  it('does not keep linking a sibling after its file is renamed', () => {
    const session = makeSession();
    expect(completion(session, controllerFile, controllerText, 'helper.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'save' })
    );
    session.renameFile(helperFile, '/workspace/aura/Demo/RenamedHelper.js');
    expect(
      completion(session, controllerFile, controllerText, 'helper.')?.entries.some(
        entry => entry.name === 'save' && entry.kind !== ts.ScriptElementKind.warning
      )
    ).not.toBe(true);
    expect(
      session.service
        .getDefinitionAtPosition(controllerFile, controllerText.indexOf('helper.save') + 8)
        ?.some(definition => definition.fileName === helperFile)
    ).not.toBe(true);
    session.close();
  });

  it('distinguishes identical bundle/member names under multiple package roots', () => {
    const secondController = '/workspace/other/aura/Demo/DemoController.js';
    const secondHelper = '/workspace/other/aura/Demo/DemoHelper.js';
    const files = new Map([
      [secondController, controllerText],
      [secondHelper, helperText],
      [
        '/workspace/jsconfig.json',
        JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true }, include: ['**/*.js'] })
      ]
    ]);
    const session = makeSession({ files, config: { roots: ['/workspace/aura', '/workspace/other/aura'] } });
    const locations = session.service.findRenameLocations(
      controllerFile,
      controllerText.indexOf('helper.save') + 8,
      false,
      false,
      {}
    );
    expect(locations?.map(location => location.fileName).toSorted()).toEqual([controllerFile, helperFile]);
    const secondLocations = session.service.findRenameLocations(
      secondController,
      controllerText.indexOf('helper.save') + 8,
      false,
      false,
      {}
    );
    expect(secondLocations?.map(location => location.fileName).toSorted()).toEqual([secondController, secondHelper]);
    session.close();
  });

  it('never exposes private module names through selected results or auto-imports', () => {
    const session = makeSession();
    const results = ['helper,', 'helper.save', 'component,', '$A.util.isEmpty'].flatMap(needle => {
      const position = controllerText.indexOf(needle) + 2;
      return [
        session.service.getQuickInfoAtPosition(controllerFile, position),
        session.service.getDefinitionAtPosition(controllerFile, position),
        session.service.getTypeDefinitionAtPosition(controllerFile, position)
      ];
    });
    const entries = completion(session, controllerFile, controllerText, 'helper.')?.entries ?? [];
    const details = entries.map(entry =>
      session.service.getCompletionEntryDetails(
        controllerFile,
        controllerText.indexOf('helper.') + 7,
        entry.name,
        {},
        undefined,
        {},
        entry.data
      )
    );
    expect(JSON.stringify([...results, ...details])).not.toContain('.__aura_typescript_');
    expect(
      session.service
        .getCompletionsAtPosition(controllerFile, controllerText.indexOf('const alias'), {
          includeCompletionsForModuleExports: true
        })
        ?.entries.some(entry => JSON.stringify(entry).includes('.__aura_typescript_'))
    ).not.toBe(true);
    session.close();
  });

  it('does not serialize compiler Symbols from includeSymbol completion requests', () => {
    const session = makeSession();
    const result = session.service.getCompletionsAtPosition(
      controllerFile,
      controllerText.indexOf('alias.') + 'alias.'.length,
      { includeSymbol: true }
    );
    expect(result?.entries).toContainEqual(expect.objectContaining({ name: 'getGlobalId', symbol: undefined }));
    expect(JSON.stringify(result)).not.toContain('.__aura_typescript_');
    session.close();
  });
});
