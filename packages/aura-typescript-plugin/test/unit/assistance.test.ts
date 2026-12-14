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
  declarationsFile,
  display,
  helperFile,
  helperText,
  makeSession,
  rendererFile
} from '../sessionHarness.js';

describe('Aura contextual assistance', () => {
  it('types positional aliases, event chains and sibling helper without changing source', () => {
    const session = makeSession();
    expect(
      display(session.service.getQuickInfoAtPosition(controllerFile, controllerText.indexOf('alias.get') + 2))
    ).toContain('Aura.Component');
    expect(
      display(session.service.getQuickInfoAtPosition(controllerFile, controllerText.indexOf('event.fire') + 2))
    ).toContain('Aura.Event');
    expect(
      display(session.service.getQuickInfoAtPosition(controllerFile, controllerText.indexOf('helper.save') + 8))
    ).toContain('string');
    expect(completion(session, controllerFile, controllerText, '$A.util.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'isEmpty', kind: 'method' })
    );
    const helperDefinition = session.service.getDefinitionAtPosition(
      controllerFile,
      controllerText.indexOf('helper.save') + 8
    );
    expect(helperDefinition).toContainEqual(
      expect.objectContaining({ fileName: helperFile, textSpan: { start: helperText.indexOf('save'), length: 4 } })
    );
    expect(
      session.service.getTypeDefinitionAtPosition(controllerFile, controllerText.indexOf('alias.get') + 2)
    ).toContainEqual(expect.objectContaining({ fileName: declarationsFile }));
    session.close();
  });

  it('preserves explicit and partial parameter JSDoc, returns and inner shadowing', () => {
    const text = `({
      /** @param {number} component */
      run: function(component, event, helper) {
        component.toFixed(); event.fire();
        function inner(event) { event.missing(); }
        return component.toFixed();
      }
    });`;
    const session = makeSession({ files: new Map([[controllerFile, text]]) });
    expect(
      display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('component.toFixed') + 2))
    ).toContain('number');
    expect(display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('event.fire') + 2))).toContain(
      'Aura.Event'
    );
    expect(
      completion(session, controllerFile, text, 'component.')?.entries.some(
        entry => entry.name === 'getGlobalId' && entry.kind === ts.ScriptElementKind.memberFunctionElement
      )
    ).not.toBe(true);
    expect(
      completion(session, controllerFile, text, 'event.missing')?.entries.some(
        entry => entry.name === 'fire' && entry.kind === ts.ScriptElementKind.memberFunctionElement
      )
    ).not.toBe(true);
    session.close();
  });

  it('does not force helper arbitrary arguments to Component', () => {
    const session = makeSession({
      files: new Map([[helperFile, '({ save: function(value) { value.unknown(); return value; } });']])
    });
    session.open(helperFile);
    expect(display(session.service.getQuickInfoAtPosition(helperFile, 20))).not.toContain('Aura.Component');
    session.close();
  });

  it('preserves an explicit JSDoc type on the top-level object expression', () => {
    const text =
      '/** @type {{ run: (component: number) => string }} */\n({ run: function(component) { return component.toFixed(); } });';
    const session = makeSession({ files: new Map([[controllerFile, text]]) });
    expect(
      display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('component.toFixed') + 2))
    ).toContain('number');
    expect(
      display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('run: function') + 2))
    ).toContain('string');
    session.close();
  });

  it('types renderer component/helper conventions', () => {
    const text = '({ render: function(component, helper) { component.getGlobalId(); helper.save(3); } });';
    const session = makeSession({ files: new Map([[rendererFile, text]]) });
    session.open(rendererFile);
    expect(completion(session, rendererFile, text, 'component.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
    );
    expect(session.service.getDefinitionAtPosition(rendererFile, text.indexOf('helper.save') + 8)).toContainEqual(
      expect.objectContaining({ fileName: helperFile })
    );
    session.close();
  });

  it('refreshes actual unsaved helper changes, deletes old symbols and rejects stale completion details', () => {
    const session = makeSession();
    session.open(helperFile);
    const before = completion(session, controllerFile, controllerText, 'helper.');
    const entry = before?.entries.find(candidate => candidate.name === 'save');
    assert(entry);
    expect(
      session.service.getCompletionEntryDetails(
        controllerFile,
        controllerText.indexOf('helper.') + 7,
        'save',
        {},
        undefined,
        {},
        entry.data
      )?.displayParts.length
    ).toBeGreaterThan(0);
    const changed = "\r\n({ newer: function() { return '😀'; } });\r\n";
    session.change(helperFile, helperText, changed);
    const after = completion(session, controllerFile, controllerText, 'helper.');
    expect(after?.entries).toContainEqual(expect.objectContaining({ name: 'newer' }));
    expect(after?.entries.some(candidate => candidate.name === 'save')).toBe(false);
    expect(
      session.service.getCompletionEntryDetails(
        controllerFile,
        controllerText.indexOf('helper.') + 7,
        'save',
        {},
        undefined,
        {},
        entry.data
      )
    ).toBeUndefined();
    const editedController = controllerText.replace('helper.save', 'helper.newer');
    session.change(controllerFile, controllerText, editedController);
    expect(
      session.service.getDefinitionAtPosition(controllerFile, editedController.indexOf('helper.newer') + 8)
    ).toContainEqual(
      expect.objectContaining({ fileName: helperFile, textSpan: { start: changed.indexOf('newer'), length: 5 } })
    );
    session.close();
  });

  it('keeps mixed-project unrelated JavaScript untyped and obeys config gates', () => {
    const plainFile = '/workspace/plain.js';
    const plainText = '$A.util.isEmpty(3);';
    const session = makeSession({ files: new Map([[plainFile, plainText]]) });
    session.open(plainFile);
    expect(
      completion(session, plainFile, plainText, '$A.util.')?.entries.some(
        entry => entry.name === 'isEmpty' && entry.kind === ts.ScriptElementKind.memberFunctionElement
      )
    ).not.toBe(true);
    session.configure({ enable: false });
    expect(
      completion(session, controllerFile, controllerText, 'alias.')?.entries.some(
        entry => entry.name === 'getGlobalId' && entry.kind === ts.ScriptElementKind.memberFunctionElement
      )
    ).not.toBe(true);
    session.configure({ enable: true });
    expect(completion(session, controllerFile, controllerText, 'alias.')?.entries).toContainEqual(
      expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
    );
    session.close();
  });
});
