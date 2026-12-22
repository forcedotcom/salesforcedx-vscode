/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Mock as VitestMock } from 'vitest';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { type Middleware } from 'vscode-languageclient/node';
import { URI } from 'vscode-uri';
import type { RecordedSpan } from './testUtils/recordingTracer';

// Record every span (name + attrs + ended flag) so the apex.lsp.client rotation can be asserted:
// each createLanguageServer opens exactly one client span; a restart ends the prior one and opens a
// new one; onTelemetry writes attrs onto the current live span. Prefixed `mock*` for mock hoisting.
const mockRecordedSpans: RecordedSpan[] = [];
let mockCapabilities: Record<string, 'enabled' | 'disabled'>;
let mockSoqlExtensionInstalled = false;

const clientSpans = (): RecordedSpan[] => mockRecordedSpans.filter(s => s.name === 'apex.lsp.client');

vi.mock('../../src/services/runtime', async () => {
  const { createRecordingRuntimeMock } = await import('./testUtils/recordingTracer.js');
  const { succeed } = await import('effect/Effect');
  return createRecordingRuntimeMock(() => mockRecordedSpans, {
    provideExtensionProvider: true,
    settingsGetValue: (_section: string, key: string, defaultValue?: unknown) =>
      succeed(mockCapabilities[key] ?? defaultValue)
  });
});

// Stub the java/requirements resolution so createServer doesn't touch the filesystem/JDK.
vi.mock('../../src/requirements', async () => {
  const { succeed } = await import('effect/Effect');
  return {
    resolveRequirements: vi.fn(() => succeed({ java_home: '/mock/java', java_memory: 4096 }))
  };
});

// No services extension → no scan config.
vi.mock('../../src/languageServerScanConfig', async () => {
  const { void: effectVoid } = await import('effect/Effect');
  return { buildMetadataRegistryScanConfig: effectVoid };
});

// Capture the onTelemetry callback so tests can drive Jorje telemetry events at will.
type TelemetryData = { properties?: Record<string, string>; measures?: Record<string, number> };
let capturedOnTelemetry: ((data: TelemetryData) => void) | undefined;
vi.mock('../../src/apexLanguageClient', () => ({ ApexLanguageClient: vi.fn() }));

import { SettingsService } from '@salesforce/vscode-services/v2';
import { ApexLanguageClient } from '../../src/apexLanguageClient';
import { createLanguageServer } from '../../src/languageServer';
import { nls } from '../../src/messages';
import { resolveRequirements } from '../../src/requirements';
import { getRuntime } from '../../src/services/runtime';

const runCreateLanguageServer = (context: vscode.ExtensionContext) =>
  getRuntime().runPromise(createLanguageServer(context));

describe('languageServer client span', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRecordedSpans.length = 0;
    mockCapabilities = {
      'advanced.capabilities.hover': 'enabled',
      'advanced.capabilities.completions': 'enabled',
      'advanced.capabilities.documentSymbols': 'disabled',
      'advanced.capabilities.codeLenses': 'enabled'
    };
    mockSoqlExtensionInstalled = false;
    capturedOnTelemetry = undefined;
    // resetMocks:true wipes module-scope implementations before each test — re-establish them here.
    (resolveRequirements as VitestMock).mockReturnValue(Effect.succeed({ java_home: '/mock/java', java_memory: 4096 }));
    (ApexLanguageClient as unknown as VitestMock).mockImplementation(
      // Vitest constructor mocks require a constructible function, not an arrow function.
      // eslint-disable-next-line prefer-arrow/prefer-arrow-functions
      function mockApexLanguageClient() {
        return {
          onTelemetry: (cb: (data: TelemetryData) => void) => {
            capturedOnTelemetry = cb;
          }
        };
      }
    );
    // Return the caller-supplied default so array settings stay iterable and boolean settings stay boolean.
    (vscode.workspace.getConfiguration as VitestMock) = vi.fn().mockReturnValue({
      get: (_key: string, def?: unknown) => def
    });
    (vscode.extensions.getExtension as VitestMock).mockImplementation((id: string) =>
      id === 'salesforce.salesforcedx-vscode-services'
        ? {
            isActive: true,
            exports: {
              v2: {
                services: {
                  SettingsService,
                  ConnectionService: { use: () => Effect.succeed({ getAuthInfoFields: () => ({}) }) },
                  ProjectService: {
                    use: () =>
                      Effect.succeed({ getSfProjectJson: () => ({ getContents: () => ({ namespace: 'ns' }) }) })
                  }
                }
              }
            }
          }
        : id === 'salesforce.salesforcedx-vscode-soql' && mockSoqlExtensionInstalled
          ? {}
          : undefined
    );
  });

  const mockContext = {
    extensionPath: '/mock/extension/path',
    extension: { packageJSON: { languageServerDir: 'dist' } }
  } as unknown as vscode.ExtensionContext;

  it('opens exactly one apex.lsp.client root span per lifetime', async () => {
    await runCreateLanguageServer(mockContext);
    expect(clientSpans()).toHaveLength(1);
    expect(clientSpans()[0].ended).toBe(false);
  });

  it('onTelemetry writes allowlisted attrs onto the live client span', async () => {
    await runCreateLanguageServer(mockContext);
    capturedOnTelemetry?.({ properties: { Feature: 'ApexLanguageServer', extra: 'v' }, measures: { count: 3 } });
    await new Promise(r => setImmediate(r));
    const span = clientSpans()[0];
    expect(span.attributes.get('Feature')).toBe('ApexLanguageServer');
    expect(span.attributes.get('extra')).toBe('v');
    expect(span.attributes.get('count')).toBe(3);
  });

  it('a blocked telemetry feature is not written onto the client span', async () => {
    await runCreateLanguageServer(mockContext);
    capturedOnTelemetry?.({ properties: { Feature: 'Hover' }, measures: {} });
    await new Promise(r => setImmediate(r));
    expect(clientSpans()[0].attributes.has('Feature')).toBe(false);
  });

  it('fails createServer with a requirements-phase setup error', async () => {
    (resolveRequirements as VitestMock).mockReturnValue(Effect.fail({ error: 'no java found' }));
    const error = await getRuntime().runPromise(createLanguageServer(mockContext).pipe(Effect.flip));
    expect(error).toMatchObject({
      _tag: 'ApexLanguageClientSetupError',
      phase: 'requirements'
    });
  });

  it('restart ends the prior client span and opens exactly one new live span', async () => {
    await runCreateLanguageServer(mockContext);
    const first = clientSpans()[0];
    await runCreateLanguageServer(mockContext);
    const spans = clientSpans();
    expect(spans).toHaveLength(2);
    expect(first.ended).toBe(true);
    expect(spans[1].ended).toBe(false);
  });

  it('handleDiagnostics sets source when missing and preserves existing source', async () => {
    await runCreateLanguageServer(mockContext);
    const clientOptions = (ApexLanguageClient as unknown as VitestMock).mock.calls[0][3] as {
      middleware: {
        handleDiagnostics: NonNullable<Middleware['handleDiagnostics']>;
      };
    };
    const handleDiagnostics = clientOptions.middleware.handleDiagnostics;
    expect(handleDiagnostics).toEqual(expect.any(Function));

    const uri = URI.file('/tmp/Demo.cls');
    const withoutSource = { message: 'Unknown method', source: undefined } as vscode.Diagnostic;
    const withSource = { message: 'Other', source: 'Custom' } as vscode.Diagnostic;
    const next = vi.fn();

    handleDiagnostics(uri, [withoutSource, withSource], next);

    expect(withoutSource.source).toBe(nls.localize('client_name'));
    expect(withSource.source).toBe('Custom');
    expect(next).toHaveBeenCalledWith(uri, [withoutSource, withSource]);
  });

  it.each(['', '.delegate'])('updates Apex Run CodeLens titles as coverage changes (suffix "%s")', async suffix => {
    await runCreateLanguageServer(mockContext);
    const { middleware } = vi.mocked(ApexLanguageClient).mock.calls[0][3];
    const provide = middleware?.provideCodeLenses;
    if (!provide) throw new Error('Missing CodeLens middleware');

    const range = new vscode.Range(0, 0, 0, 1);
    const next = () => [
      new vscode.CodeLens(range, {
        command: `sf.apex.test.class.run${suffix}`,
        title: 'Run All Tests',
        arguments: ['ns.Demo']
      }),
      new vscode.CodeLens(range, {
        command: `sf.apex.test.method.run${suffix}`,
        title: 'Run Test',
        arguments: ['ns.Demo.check']
      }),
      new vscode.CodeLens(range, {
        command: 'sf.apex.test.method.debug',
        title: 'Debug Test',
        arguments: ['ns.Demo.check']
      })
    ];
    for (const enabled of [false, true, false]) {
      vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
        ...vscode.workspace.getConfiguration(),
        get: vi.fn().mockReturnValue(enabled)
      });
      const lenses = await provide({} as vscode.TextDocument, {} as vscode.CancellationToken, next);
      expect(vscode.workspace.getConfiguration().get).toHaveBeenCalledWith(
        'salesforcedx-vscode-apex-testing.retrieve-test-code-coverage',
        false
      );
      expect(lenses?.map(lens => lens.command)).toEqual([
        {
          command: `sf.apex.test.class.run${suffix}`,
          title: enabled ? 'Run All Tests with Coverage' : 'Run All Tests',
          arguments: ['Demo']
        },
        {
          command: `sf.apex.test.method.run${suffix}`,
          title: enabled ? 'Run with Coverage' : 'Run Test',
          arguments: ['Demo.check']
        },
        { command: 'sf.apex.test.method.debug', title: 'Debug Test', arguments: ['Demo.check'] }
      ]);
    }
  });

  it('suppresses document symbols when its setting is disabled', async () => {
    await runCreateLanguageServer(mockContext);
    const clientOptions = (ApexLanguageClient as unknown as VitestMock).mock.calls[0][3] as {
      middleware: {
        provideDocumentSymbols?: () => null;
      };
    };

    expect(clientOptions.middleware.provideDocumentSymbols?.()).toBeNull();
  });

  it('suppresses hover when its setting is disabled', async () => {
    mockCapabilities['advanced.capabilities.hover'] = 'disabled';

    await runCreateLanguageServer(mockContext);
    const clientOptions = (ApexLanguageClient as unknown as VitestMock).mock.calls[0][3] as {
      middleware: { provideHover?: () => null };
    };

    expect(clientOptions.middleware.provideHover?.()).toBeNull();
  });

  it('suppresses code lenses when its setting is disabled', async () => {
    mockCapabilities['advanced.capabilities.codeLenses'] = 'disabled';
    await runCreateLanguageServer(mockContext);
    const clientOptions = (ApexLanguageClient as unknown as VitestMock).mock.calls[0][3] as {
      middleware: { provideCodeLenses?: () => null };
    };

    expect(clientOptions.middleware.provideCodeLenses?.()).toBeNull();
  });

  it('suppresses completions when its setting is disabled and embedded SOQL is installed', async () => {
    mockCapabilities['advanced.capabilities.completions'] = 'disabled';
    mockSoqlExtensionInstalled = true;

    await runCreateLanguageServer(mockContext);
    const clientOptions = (ApexLanguageClient as unknown as VitestMock).mock.calls[0][3] as {
      middleware: { provideCompletionItem?: () => null };
    };

    expect(clientOptions.middleware.provideCompletionItem?.()).toBeNull();
  });
});
