/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import ts from 'typescript/lib/tsserverlibrary.js';
import init from '../../src/plugin.js';
import { controllerFile, declarationsFile, display, helperFile, makeSession, rendererFile } from '../sessionHarness.js';

const encodeProtocolJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const diagnosticJSON = (values: readonly ts.Diagnostic[]) =>
  JSON.stringify(values, (key, value: unknown) =>
    key === 'file' && typeof value === 'object' && value !== null && 'fileName' in value ? value.fileName : value
  );
const parameterDiagnostics = (values: readonly ts.Diagnostic[]) =>
  values.filter(value => value.code === 7044 || value.code === 7006);
const config = (strict: boolean) =>
  JSON.stringify({
    compilerOptions: { allowJs: true, checkJs: true, noEmit: true, noImplicitAny: strict, target: 'es2022' },
    include: ['aura/**/*.js', 'plain.js']
  });

describe('original JavaScript diagnostics with concretely typed Aura parameters', () => {
  it.each([
    {
      file: controllerFile,
      callback: 'async function(component)',
      parameters: ['component'],
      body: 'component.getGlobalId();'
    },
    {
      file: controllerFile,
      callback: 'function(component, event)',
      parameters: ['component', 'event'],
      body: 'component.getGlobalId(); event.fire();'
    },
    {
      file: controllerFile,
      callback: 'function(component, event, helper)',
      parameters: ['component', 'event', 'helper'],
      body: "component.getGlobalId(); event.fire(); helper.save('ok');"
    },
    {
      file: rendererFile,
      callback: 'function(component, helper)',
      parameters: ['component', 'helper'],
      body: "component.getGlobalId(); helper.save('ok');"
    },
    {
      file: controllerFile,
      callback: '(cmp, evt, hlp) =>',
      parameters: ['cmp', 'evt', 'hlp'],
      body: "cmp.getGlobalId(); evt.fire(); hlp.save('ok');"
    }
  ])('removes cold TS7044 only for $file $callback', ({ file, callback, parameters, body }) => {
    const text = `({ run: ${callback} { ${body} } });`;
    const files = new Map([
      [file, text],
      ['/workspace/jsconfig.json', config(false)]
    ]);
    const off = makeSession({ enabled: false, files });
    const on = makeSession({ files });
    try {
      [off, on].forEach(session => session.open(file));
      const original = off.service.getSuggestionDiagnostics(file);
      expect(
        parameterDiagnostics(original).map(value => text.slice(value.start, value.start! + value.length!))
      ).toEqual(parameters);
      // Diagnostics must be the first query: hover must not warm contextual typing.
      expect(diagnosticJSON(on.service.getSuggestionDiagnostics(file))).toBe(
        diagnosticJSON(original.filter(value => value.code !== 7044))
      );
      expect(display(on.service.getQuickInfoAtPosition(file, text.indexOf(parameters[0]!)))).toContain(
        'Aura.Component'
      );
      expect(on.service.getProgram()?.getSourceFile(file)?.text).toBe(text);
    } finally {
      [off, on].forEach(session => session.close());
    }
  });

  it.each([false, true])(
    'retains every other diagnostic, including shadowed callbacks and body errors (strict=%s)',
    strict => {
      const text = `({
      run: function(component, event, helper) {
        component.getGlobalId(); event.fire(); helper.save('ok');
        const nested = function(component) { component.toFixed(); };
        nested(1);
        /** @type {number} */ const invalid = 'wrong';
      },
      /** @param {number} component */
      explicit: function(component) { component.missing(); },
      extra: function(component, event, helper, extra) { component.getGlobalId(); event.fire(); helper.save('ok'); extra.toFixed(); },
      data: { run: function(component) { component.toFixed(); } }
    });`;
      const plainFile = '/workspace/plain.js';
      const ordinary = 'function ordinary(component) { component.toFixed(); } ordinary(1);';
      const files = new Map([
        [controllerFile, text],
        [plainFile, ordinary],
        [helperFile, `({ save: ${ordinary.slice(0, ordinary.indexOf(' ordinary(1)'))} });`],
        ['/workspace/jsconfig.json', config(strict)]
      ]);
      const off = makeSession({ enabled: false, files });
      const on = makeSession({ files });
      try {
        [off, on].forEach(session => {
          session.open(plainFile);
          session.open(helperFile);
        });
        const method = strict ? 'getSemanticDiagnostics' : 'getSuggestionDiagnostics';
        const original = off.service[method](controllerFile);
        const positions = new Set(['component, event', 'event, helper', 'helper)'].map(needle => text.indexOf(needle)));
        const expected = original.filter(
          value => !(positions.has(value.start!) && value.code === (strict ? 7006 : 7044))
        );
        expect(parameterDiagnostics(original).length).toBeGreaterThan(3);
        expect(parameterDiagnostics(expected).length).toBeGreaterThan(0);
        expect(diagnosticJSON(on.service[method](controllerFile))).toBe(diagnosticJSON(expected));
        [helperFile, plainFile].forEach(file => {
          expect(parameterDiagnostics(off.service[method](file)).length).toBeGreaterThan(0);
          expect(diagnosticJSON(on.service[method](file))).toBe(diagnosticJSON(off.service[method](file)));
        });
        const semantic = on.service.getSemanticDiagnostics(controllerFile);
        expect(semantic.some(value => value.code === 2322)).toBe(true);
        expect(
          semantic.some(
            value => value.code === 2339 && text.slice(value.start, value.start! + value.length!) === 'missing'
          )
        ).toBe(true);
        expect(
          JSON.stringify(on.request('projectInfo', { file: controllerFile, needFileNameList: true }))
        ).not.toContain('.__aura_typescript_');
      } finally {
        [off, on].forEach(session => session.close());
      }
    }
  );

  it.each([
    { name: 'missing declarations', config: { declarationsPath: '/missing.d.ts' }, files: new Map<string, string>() },
    {
      name: 'unresolved Aura types',
      config: {},
      files: new Map([[declarationsFile, 'export declare const $A: unknown;']])
    },
    {
      name: 'empty Aura types',
      config: {},
      files: new Map([[declarationsFile, 'export namespace Aura { interface Component {} interface Event {} }']])
    },
    ...['any', 'unknown', 'never'].map(type => ({
      name: `unusable ${type} Aura types`,
      config: {},
      files: new Map([[declarationsFile, `export namespace Aura { type Component = ${type}; type Event = ${type}; }`]])
    })),
    { name: 'missing helper source', config: {}, files: new Map([[helperFile, 'notAnAuraObject();']]) },
    { name: 'empty helper object', config: {}, files: new Map([[helperFile, '({});']]) }
  ])('keeps implicit-any diagnostics without concrete type proof: $name', ({ config: pluginConfig, files: extra }) => {
    const text =
      "({ run: function(component, event, helper) { component.getGlobalId(); event.fire(); helper.save('ok'); } });";
    const files = new Map([[controllerFile, text], ['/workspace/jsconfig.json', config(false)], ...extra]);
    const off = makeSession({ enabled: false, files });
    const on = makeSession({ config: pluginConfig, files });
    try {
      const original = off.service.getSuggestionDiagnostics(controllerFile);
      const unproven = extra.has(helperFile)
        ? [text.indexOf('helper)')]
        : [text.indexOf('component,'), text.indexOf('event,')];
      const expected = original.filter(value => unproven.includes(value.start!));
      expect(expected.length).toBeGreaterThan(0);
      const actual = on.service.getSuggestionDiagnostics(controllerFile);
      expect(diagnosticJSON(actual.filter(value => unproven.includes(value.start!)))).toBe(diagnosticJSON(expected));
    } finally {
      [off, on].forEach(session => session.close());
    }
  });

  it('returns retained diagnostic objects unchanged and in their original order', () => {
    const originals: ts.DiagnosticWithLocation[][] = [];
    const text =
      '({ run: function(component) { component.getGlobalId(); const nested = function(value) { value.toFixed(); }; nested(1); } });';
    const session = makeSession({
      files: new Map([
        [controllerFile, text],
        ['/workspace/jsconfig.json', config(false)]
      ]),
      factory: modules => {
        const plugin = init(modules);
        return {
          ...plugin,
          create: info => {
            const read = info.languageService.getSuggestionDiagnostics.bind(info.languageService);
            info.languageService.getSuggestionDiagnostics = file => {
              const diagnostics = read(file);
              originals.push(diagnostics);
              return diagnostics;
            };
            return plugin.create(info);
          }
        };
      }
    });
    try {
      const actual = session.service.getSuggestionDiagnostics(controllerFile);
      const expected = originals[0]?.filter(value => value.start !== text.indexOf('component)'));
      expect(expected).toHaveLength(1);
      expect(actual).toHaveLength(1);
      actual.forEach((value, index) => expect(value).toBe(expected?.[index]));
    } finally {
      session.close();
    }
  });

  it('delivers filtered geterr diagnostics without losing registered ScriptInfos or leaking virtual files', () =>
    Effect.gen(function* () {
      const text =
        '({ run: async function(component) { component.getGlobalId(); const ordinary = function(value) { return value.toFixed(); }; ordinary(1); } });';
      const session = yield* Effect.acquireRelease(
        Effect.sync(() =>
          makeSession({
            canUseEvents: true,
            files: new Map([
              [controllerFile, text],
              ['/workspace/jsconfig.json', config(false)]
            ])
          })
        ),
        current => Effect.sync(() => current.close())
      );
      session.request('geterr', { files: [controllerFile], delay: 0 });
      yield* Effect.sleep('200 millis');
      const suggestions = session.events.filter(event => event.name === 'suggestionDiag');
      expect(suggestions).toHaveLength(1);
      expect(suggestions[0]?.body).toEqual(
        expect.objectContaining({
          file: controllerFile,
          diagnostics: [expect.objectContaining({ code: 7044, text: expect.stringContaining("Parameter 'value'") })]
        })
      );
      expect(yield* encodeProtocolJson(session.events.filter(event => event.name.endsWith('Diag')))).not.toContain(
        '.__aura_typescript_'
      );
      expect(session.request('suggestionDiagnosticsSync', { file: controllerFile })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 7044, text: expect.stringContaining("Parameter 'value'") })
        ])
      );
      expect(display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('component)')))).toContain(
        'Aura.Component'
      );
      expect(
        session.project
          .getScriptFileNames()
          .filter(file => file.includes('.__aura_typescript_'))
          .every(file => session.project.projectService.getScriptInfo(file)?.isAttached(session.project))
      ).toBe(true);
      expect(
        yield* encodeProtocolJson(session.request('projectInfo', { file: controllerFile, needFileNameList: true }))
      ).not.toContain('.__aura_typescript_');
    }).pipe(Effect.scoped, Effect.runPromise));
});

describe('TypeScript diagnostic exception identity and root restoration', () => {
  it.each(
    [true, false].flatMap(enabled =>
      (['getSuggestionDiagnostics', 'getSemanticDiagnostics'] as const).flatMap(method =>
        [false, ...(enabled ? [true] : [])].flatMap(checker =>
          [false, true].map(cancellation => ({ enabled, method, checker, cancellation }))
        )
      )
    )
  )(
    'preserves original exception (enabled=$enabled, method=$method, checker=$checker, cancellation=$cancellation)',
    ({ enabled, method, checker, cancellation }) => {
      const injected: ts.LanguageService[] = [];
      const text =
        "({ run: function(component, event, helper) { component.getGlobalId(); event.fire(); helper.save('ok'); } });";
      const session = makeSession({
        enabled,
        files: new Map([
          [controllerFile, text],
          ['/workspace/jsconfig.json', config(method === 'getSemanticDiagnostics')]
        ]),
        factory: modules => {
          const plugin = init(modules);
          return {
            ...plugin,
            create: info => {
              injected.push(info.languageService);
              return plugin.create(info);
            }
          };
        }
      });
      const external = injected[0];
      assert(external);
      const exception = cancellation ? new ts.OperationCanceledException() : new Error('SDK diagnostic failure');
      const fail = vi.fn((): never => {
        throw exception;
      });
      try {
        if (checker) {
          const getProgram = external.getProgram.bind(external);
          vi.spyOn(external, 'getProgram').mockImplementation(() => {
            const program = getProgram();
            assert(program);
            vi.spyOn(program.getTypeChecker(), 'getTypeAtLocation').mockImplementation(fail);
            return program;
          });
        } else vi.spyOn(external, method).mockImplementation(fail);
        const invoke = vi.fn(() => session.service[method](controllerFile));
        expect(invoke).toThrow();
        expect(invoke.mock.results[0]?.value).toBe(exception);
        expect(fail).toHaveBeenCalledOnce();
        vi.restoreAllMocks();
        if (enabled)
          expect(display(session.service.getQuickInfoAtPosition(controllerFile, text.indexOf('component,')))).toContain(
            'Aura.Component'
          );
        expect(session.service.getProgram()?.getSourceFile(controllerFile)?.text).toBe(text);
      } finally {
        vi.restoreAllMocks();
        session.close();
      }
    }
  );
});
