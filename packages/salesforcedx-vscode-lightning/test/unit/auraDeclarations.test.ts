/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as FileSystem from '@effect/platform/FileSystem';
import * as Effect from 'effect/Effect';
import * as ts from 'typescript';
import inventory from '../auraDeclarations/publicApiInventory.json';
import { runTest } from '../runTest';

const interfaceMembers = Effect.fn('test.auraDeclarationMembers')(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const declaration = ts.createSourceFile(
    'aura.d.ts',
    yield* fs.readFileString(require.resolve('../../src/resources/typings/aura.d.ts')),
    ts.ScriptTarget.Latest,
    true
  );
  const members: ts.TypeElement[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === name) {
      members.push(...node.members);
    }
    ts.forEachChild(node, visit);
  };
  visit(declaration);
  return members;
});

describe('audited Aura public API inventory', () => {
  it.each(inventory.interfaces)('$name covers exactly the approved historical public methods', entry =>
    runTest(
      interfaceMembers(entry.name).pipe(
        Effect.andThen(members =>
          Effect.sync(() => {
            const methods = members.filter(ts.isMethodSignature).map(member => member.name.getText());
            expect([...new Set(methods)].toSorted()).toEqual(
              [...entry.methods.split(' '), ...(entry.supplementalMethods?.split(' ') ?? [])].toSorted()
            );
          })
        )
      )
    )
  );

  it('exposes only the approved $A service properties', () =>
    runTest(
      interfaceMembers('Aura').pipe(
        Effect.andThen(members =>
          Effect.sync(() => {
            const properties = members.filter(ts.isPropertySignature).map(member => member.name.getText());
            expect(properties.toSorted()).toEqual(['localizationService', 'storageService', 'util']);
          })
        )
      )
    ));

  it('has no wildcard members masking missing public APIs', () =>
    runTest(
      Effect.forEach(inventory.interfaces, entry => interfaceMembers(entry.name)).pipe(
        Effect.andThen(members =>
          Effect.sync(() => {
            expect(members.flat().filter(ts.isIndexSignatureDeclaration)).toEqual([]);
          })
        )
      )
    ));
});
