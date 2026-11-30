/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import assert from 'node:assert/strict';
// eslint-disable-next-line import/no-extraneous-dependencies -- Repository-root TypeScript; minimal reproduction of asynchronous plugin snapshot caching.
import ts from 'typescript/lib/tsserverlibrary.js';

await Effect.runPromise(
  Effect.sync(() => {
    const file = '/aura/Demo/DemoController.js';
    const original = '({ run: function(cmp) { cmp.getGlobalId(); } });';
    const projected = original.replace('run:', '/** @param {AuraComponent} cmp */ run:');
    const host: ts.LanguageServiceHost = {
      getCompilationSettings: () => ({ allowJs: true, noLib: true }),
      getCurrentDirectory: () => '/',
      getDefaultLibFileName: () => '/lib.d.ts',
      getScriptFileNames: () => [file],
      getScriptSnapshot: () => ts.ScriptSnapshot.fromString(original),
      getScriptVersion: () => '1',
      getProjectVersion: () => '1',
      fileExists: name => name === file,
      readFile: name => (name === file ? original : undefined)
    };
    const service = ts.createLanguageService(host);
    assert.equal(service.getProgram()?.getSourceFile(file)?.text, original);
    // Matches browser plugin import: an already warmed program, then snapshot replacement.
    host.getScriptSnapshot = () => ts.ScriptSnapshot.fromString(projected);
    assert.equal(
      service.getProgram()?.getSourceFile(file)?.text,
      original,
      'unchanged project version skips synchronization'
    );
    host.getProjectVersion = () => '1:aura-ts-poc';
    assert.equal(
      service.getProgram()?.getSourceFile(file)?.text,
      original,
      'unchanged script version reuses original source'
    );
    host.getScriptVersion = () => '1:aura-ts-poc';
    host.getProjectVersion = () => '2:aura-ts-poc';
    assert.equal(service.getProgram()?.getSourceFile(file)?.text, projected, 'both version layers must invalidate');
    service.dispose();
    return {
      typescript: ts.version,
      checks: [
        'warm original',
        'snapshot alone stale',
        'project version alone stale',
        'project + script versions refresh'
      ]
    };
  }).pipe(Effect.tap(Effect.log))
);
