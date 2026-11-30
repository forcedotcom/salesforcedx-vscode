/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import ts from 'typescript/lib/tsserverlibrary.js';
import { fileURLToPath } from 'node:url';
import {
  completion,
  controllerFile,
  controllerText,
  declarationsFile,
  display,
  helperFile,
  makeSession
} from '../sessionHarness.js';

it('uses the shipped canonical Aura module without installing its globals into unrelated JavaScript', () => {
  const declarations = ts.sys.readFile(
    fileURLToPath(new URL('../../../salesforcedx-vscode-lightning/src/resources/typings/aura.d.ts', import.meta.url))
  );
  assert(declarations);
  const session = makeSession({
    files: new Map([
      [declarationsFile, declarations],
      ['/workspace/plain.js', '$A.getRoot();']
    ])
  });
  expect(completion(session, controllerFile, controllerText, 'alias.')?.entries).toContainEqual(
    expect.objectContaining({ name: 'getGlobalId', kind: 'method' })
  );
  expect(session.service.getSemanticDiagnostics('/workspace/plain.js')).toContainEqual(
    expect.objectContaining({ code: 2304 })
  );
  session.close();
});

it('retains contextual this return flow with canonical declarations and generated project settings', () => {
  const declarations = ts.sys.readFile(
    fileURLToPath(new URL('../../../salesforcedx-vscode-lightning/src/resources/typings/aura.d.ts', import.meta.url))
  );
  assert(declarations);
  const text = `({
  run: function(cmp, evt, tools) {
    cmp.getType();
    cmp.addEventHandler('change', function(changeEvent) { changeEvent.getName(); });
    const action = cmp.get('c.save');
    if (action) { action.setParam('recordId', '001'); action.getName().toUpperCase(); }
    $A.util.isEmpty('');
    const eventAlias = $A.get('e.c:ready');
    eventAlias.setParams({}).fire();
    cmp.get('c.save').setParams({});
    evt.getParam('name');
    tools.save(cmp);
    $A.localizationService.formatDate(new Date());
    const alias = cmp; alias.getGlobalId();
    const result = this.other(); result.toUpperCase();
    const contextualResult = this.typedOther(cmp); contextualResult.toUpperCase();
  },
  other: function() { return 'ok'; },
  typedOther: function(cmp) { return cmp.getGlobalId(); },
  /** @param {string} text */
  annotated: function(text) { text.toUpperCase(); },
  standardApis: async function() {
    const storage = $A.storageService.initStorage({ name: 'production' });
    const size = await storage.getSize(); size.toFixed();
  }
});`;
  const session = makeSession({
    files: new Map([
      [controllerFile, text],
      [declarationsFile, declarations],
      [
        helperFile,
        '({ /** @param {Aura.Component} component @returns {string} */ save:function(component){return component.getGlobalId();}, other:function(){return "ok";}, viaThis:function(){const helperResult=this.other(); helperResult.toUpperCase();} });'
      ],
      [
        '/workspace/jsconfig.json',
        '{"compilerOptions":{"allowJs":true,"checkJs":true,"noEmit":true},"include":["aura/**/*.js"]}'
      ]
    ])
  });
  const info = display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('contextualResult =')));
  expect(info).toContain('string');
  expect(completion(session, controllerFile, text, 'contextualResult.')?.entries).toContainEqual(
    expect.objectContaining({ name: 'toUpperCase', kind: 'method' })
  );
  expect(
    session.service.getSignatureHelpItems(
      controllerFile,
      text.indexOf('contextualResult.') + 'contextualResult.'.length,
      undefined
    )
  ).toBeUndefined();
  const typeSignature = session.service.getSignatureHelpItems(
    controllerFile,
    text.indexOf('cmp.getType(') + 'cmp.getType('.length,
    undefined
  );
  expect(
    typeSignature?.items.map(item => ts.displayPartsToString([...item.prefixDisplayParts, ...item.suffixDisplayParts]))
  ).toEqual(['getType(): string']);
  session.close();
});
