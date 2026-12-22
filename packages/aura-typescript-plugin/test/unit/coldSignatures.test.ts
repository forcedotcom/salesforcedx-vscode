/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import ts from 'typescript/lib/tsserverlibrary.js';
import { fileURLToPath } from 'node:url';
import { controllerFile, declarationsFile, helperFile, makeSession } from '../sessionHarness.js';

it('keeps Aura helper overloads when documentation links to a synthetic declaration', () => {
  const helper = `({
    /**
     * Linked {@link $A} and {@link String}.
     * @overload
     * @param {string} value
     * @returns {string}
     */
    /**
     * @overload
     * @param {number} value
     * @returns {number}
     */
    /** @param {string | number} value */
    save: function(value) { return value; }
  });`;
  const text = '({ run: function(cmp, event, helper) { helper.save("value"); } });';
  const session = makeSession({
    files: new Map([
      [controllerFile, text],
      [helperFile, helper]
    ])
  });
  try {
    const position = text.indexOf('helper.save(') + 'helper.save('.length;
    const signature = session.service.getSignatureHelpItems(controllerFile, position, undefined);
    expect(signature?.items.map(item => ts.displayPartsToString(item.suffixDisplayParts))).toEqual([
      '): string',
      '): number'
    ]);
    expect(signature?.items[0]?.documentation).toEqual([
      { kind: 'text', text: 'Linked ' },
      { kind: 'text', text: '$A' },
      { kind: 'text', text: ' and ' },
      { kind: 'link', text: '{@link ' },
      expect.objectContaining({ kind: 'linkName', text: 'String', target: expect.any(Object) }),
      { kind: 'link', text: '}' },
      { kind: 'text', text: '.' }
    ]);
  } finally {
    session.close();
  }
});

const declarations = ts.sys.readFile(
  fileURLToPath(new URL('../../../salesforcedx-vscode-lightning/src/resources/typings/aura.d.ts', import.meta.url))
);
assert(declarations);

const coldSignature = (
  text: string,
  needle: string,
  expected: string,
  parameterNames: readonly string[] = [],
  argumentIndex = 0
) => {
  const session = makeSession({
    files: new Map([
      [controllerFile, text],
      [declarationsFile, declarations]
    ])
  });
  try {
    const position = text.indexOf(needle) + needle.length;
    // First semantic request in a fresh, real tsserver project: no hover/completion warmup.
    const frontend = session.request('signatureHelp', { file: controllerFile, line: 1, offset: position + 1 });
    expect(frontend).toMatchObject({
      argumentIndex,
      applicableSpan: { start: { line: 1, offset: position + 1 }, end: { line: 1, offset: position + 2 } },
      items: expect.arrayContaining([
        expect.objectContaining({
          parameters: parameterNames.map(name => expect.objectContaining({ name })),
          suffixDisplayParts: expect.arrayContaining([
            { text: expected.slice(expected.lastIndexOf(': ') + 2), kind: 'keyword' }
          ])
        })
      ])
    });
    expect(JSON.stringify(frontend)).not.toMatch(/ClipboardItem|Promise<Blob>/);
    const signature = session.service.getSignatureHelpItems(controllerFile, position, {
      triggerReason: { kind: 'characterTyped', triggerCharacter: '(' }
    });
    assert(signature);
    const item = signature.items[signature.selectedItemIndex];
    assert(item);
    expect(ts.displayPartsToString([...item.prefixDisplayParts, ...item.suffixDisplayParts])).toBe(expected);
    expect(item.parameters.map(parameter => parameter.name)).toEqual(parameterNames);
    expect(signature.argumentIndex).toBe(argumentIndex);
    expect(signature.applicableSpan).toEqual({ start: position, length: 1 });
    expect(JSON.stringify(signature)).not.toMatch(/ClipboardItem|Promise<Blob>/);
    expect(session.project.getScriptInfo(controllerFile)?.getSnapshot().getText(0, text.length)).toBe(text);
    expect(session.files.get(controllerFile)).toBe(text);
    expect(session.writes).toEqual([]);
  } finally {
    session.close();
  }
};

describe('cold Aura signature help', () => {
  it.each(
    ['', 'async '].flatMap(asyncKeyword =>
      ['cmp', 'cmp, event', 'cmp, event, helper'].map(parameters => ({ asyncKeyword, parameters }))
    )
  )(
    'resolves $asyncKeyword callbacks with $parameters before TypeScript name fallback',
    ({ asyncKeyword, parameters }) => {
      const text = `({ action: ${asyncKeyword}function(${parameters}) { cmp.getType( } });`;
      coldSignature(text, 'cmp.getType(', 'getType(): string');
    }
  );

  it.each(['String(cmp.getType(', 'cmp?.getType?.(', 'new Map([[cmp.getType(', '({ getType: () => 1 }); cmp.getType('])(
    'selects the innermost contextual callee: %s',
    expression => {
      coldSignature(`({ action: function(cmp) { ${expression} } });`, expression, 'getType(): string');
    }
  );

  it('resolves element access without inventing a display name', () => {
    coldSignature('({ action: function(cmp) { cmp["getType"]( } });', 'cmp["getType"](', '(): string');
  });

  it.each(['action(cmp)', 'action: (cmp) =>'])('contextualizes %s callbacks', callback => {
    coldSignature(`({ ${callback} { cmp.getType( } });`, 'cmp.getType(', 'getType(): string');
  });

  it('does not replace an inner object method with a same-named Aura method', () => {
    coldSignature(
      '({ action: function(cmp) { const local = { getType() { return 7; } }; local.getType( } });',
      'local.getType(',
      'getType(): number'
    );
  });

  it('preserves explicit parameter JSDoc', () => {
    coldSignature(
      '({ /** @param {number} cmp */ action: function(cmp) { cmp.toFixed( } });',
      'cmp.toFixed(',
      'Number.toFixed(): string',
      ['fractionDigits']
    );
  });

  it('preserves contextual this and sibling helper signatures', () => {
    const text = '({ action: function(cmp) { this.other( ); }, other: function() { return "ok"; } });';
    coldSignature(text, 'this.other(', 'other(): string');
    const helperText = '({ action: function(cmp, event, helper) { helper.save( } });';
    coldSignature(helperText, 'helper.save(', 'save(): string', ['value']);
  });

  it('does not change ordinary JavaScript signature results', () => {
    const plainFile = '/workspace/plain.js';
    const text = '/** @param {number} input */ function square(input) { return input * input; } square(2, );';
    const read = (enabled: boolean) => {
      const session = makeSession({ enabled, files: new Map([[plainFile, text]]) });
      try {
        session.open(plainFile);
        return session.service.getSignatureHelpItems(plainFile, text.indexOf('2, ') + 3, undefined);
      } finally {
        session.close();
      }
    };
    expect(read(true)).toEqual(read(false));
  });
});
