/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// Controllable settings values surfaced through the mock SettingsService (replaces the old
// vi.mock('../../../src/settings') target, which is no longer in the coverage call path).
const settingsValues: { restorePrevious: boolean; disableWarnings: boolean } = {
  restorePrevious: true,
  disableWarnings: false
};
const mockAppendToChannel = vi.fn();
const mockWriteResultFiles = vi.fn();

// Build the real V4 CodeCoverageService layer over controllable V2 service values.
vi.mock('../../../src/services/extensionProvider', async () => {
  const EffectActual = await vi.importActual<typeof Effect>('effect/Effect');
  const LayerActual = await vi.importActual<typeof Layer>('effect/Layer');
  const ManagedRuntimeActual = await vi.importActual<typeof ManagedRuntime>('effect/ManagedRuntime');
  const PubSub = await import('effect/PubSub');
  const { ExtensionProviderService } = await vi.importActual<typeof EffectExtUtils>('@salesforce/effect-ext-utils');
  const { CodeCoverageService: CodeCoverageServiceActual } = await vi.importActual<typeof CodeCoverage>(
    '../../../src/codecoverage/codeCoverageService'
  );
  const { ApexTestService, ChannelService, EditorService, FsService, SettingsService } =
    await import('@salesforce/vscode-services/v2');
  const vscodeMock = await import('vscode');
  const { Utils: UtilsActual } = await import('vscode-uri');

  const mockSettingsService = {
    getValue: (_section: string, key: string, _default: unknown) =>
      EffectActual.succeed(
        key === 'restore-previous-results' ? settingsValues.restorePrevious : settingsValues.disableWarnings
      ),
    getValueOrElse: (_section: string, key: string, _default: unknown) =>
      EffectActual.succeed(
        key === 'restore-previous-results' ? settingsValues.restorePrevious : settingsValues.disableWarnings
      )
  };
  const mockChannelService = {
    appendToChannel: (message: string) => EffectActual.sync(() => mockAppendToChannel(message))
  };
  // Mock FsService delegates to vscode.workspace.fs (which the tests spy on). tryPromise so a rejected
  // fs op surfaces as an Effect failure the service's catchAll can handle (not a defect).
  const mockFsService = {
    readFile: (uri: unknown) =>
      EffectActual.tryPromise(async () => new TextDecoder().decode(await vscodeMock.workspace.fs.readFile(uri as URI))),
    stat: (uri: unknown) => EffectActual.tryPromise(() => vscodeMock.workspace.fs.stat(uri as URI)),
    readDirectoryWithTypes: (dirUri: unknown) =>
      EffectActual.tryPromise(async () =>
        (await vscodeMock.workspace.fs.readDirectory(dirUri as URI)).map(([name, type]) => ({
          uri: UtilsActual.joinPath(dirUri as URI, name),
          type
        }))
      )
  };
  const mockServicesApi = {
    v2: {
      services: {
        ApexTestService,
        EditorService,
        SettingsService,
        ChannelService,
        FsService
      }
    }
  };
  const ExtensionProviderLive = LayerActual.succeed(ExtensionProviderService, {
    getServicesApi: EffectActual.succeed(mockServicesApi)
  } as never);
  const SettingsServiceLive = LayerActual.succeed(SettingsService, mockSettingsService as never);
  const ChannelServiceLive = LayerActual.succeed(ChannelService, mockChannelService as never);
  const FsServiceLive = LayerActual.succeed(FsService, mockFsService as never);
  // merge (not provide): ExtensionProviderService is yielded at call time, so it must remain in the
  // runtime context (mirrors production, where buildAllServicesLayer keeps it ambient).
  const TestLayer = LayerActual.mergeAll(
    CodeCoverageServiceActual.layer,
    ExtensionProviderLive,
    SettingsServiceLive,
    ChannelServiceLive,
    FsServiceLive,
    LayerActual.effect(
      EditorService,
      EffectActual.map(PubSub.unbounded<vscode.TextEditor | undefined>(), pubsub => ({ pubsub }) as never)
    ),
    LayerActual.succeed(ApexTestService, {
      writeResultFiles: () => EffectActual.sync(mockWriteResultFiles)
    } as never)
  );

  return {
    ExtensionProviderService,
    AllServicesLayer: TestLayer,
    getApexTestingRuntime: () => ManagedRuntimeActual.make(TestLayer)
  };
});

vi.mock('../../../src/utils/pathHelpers', () => ({
  getTestResultsFolder: vi.fn()
}));

import type { Mock as VitestMock } from 'vitest';
import type * as EffectExtUtils from '@salesforce/effect-ext-utils';
import type { TestResult } from '@salesforce/vscode-services/v2';
import type * as Layer from 'effect/Layer';
import type * as ManagedRuntime from 'effect/ManagedRuntime';
import type * as CodeCoverage from '../../../src/codecoverage/codeCoverageService';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import {
  CodeCoverageService,
  NoCoverageForFileError,
  NoCoverageOnProjectError,
  OutOfSyncCoverageError,
  StaleResultsError
} from '../../../src/codecoverage/codeCoverageService';
import { CodeCoverageHandler, watchCoverageDecorations } from '../../../src/codecoverage/colorizer';
import { type StatusBarToggle } from '../../../src/codecoverage/statusBarToggle';
import { getApexTestingRuntime } from '../../../src/services/extensionProvider';
import { getTestResultsFolder } from '../../../src/utils/pathHelpers';
import { writeTestResultJsonFile } from '../../../src/utils/testUtils';

const orgScopedFolder = URI.file('/workspace/project/.sfdx/tools/testresults/apex/00DQI00000NGcnN2AT');
const now = Date.now();
const recentMtime = now - 1000 * 60 * 60; // 1 hour ago

const makeDocument = (uriPath: string): vscode.TextDocument =>
  ({
    uri: URI.file(uriPath),
    getText: vi.fn().mockReturnValue('public class MyClass { }'),
    lineAt: vi.fn().mockReturnValue({
      range: { start: { character: 0, line: 0 }, end: { character: 20, line: 0 } }
    }),
    lineCount: 1
  }) as unknown as vscode.TextDocument;

const setWorkspaceFolders = () => {
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    value: [{ uri: URI.file('/workspace/project'), name: 'project', index: 0 }],
    configurable: true,
    writable: true
  });
};

const encode = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj));
const lineNumbers = (ranges: readonly vscode.Range[]) => ranges.map(range => range.start.line);

describe('CodeCoverageHandler', () => {
  let mockStatusBar: StatusBarToggle;
  let mockEditor: vscode.TextEditor;
  let handler: CodeCoverageHandler;

  beforeEach(() => {
    settingsValues.restorePrevious = true;
    settingsValues.disableWarnings = false;
    mockAppendToChannel.mockClear();
    mockWriteResultFiles.mockReset();

    const statusBar = {
      isHighlightingEnabled: false,
      toggle: vi.fn((enabled: boolean) => {
        statusBar.isHighlightingEnabled = enabled;
      }),
      dispose: vi.fn()
    };
    mockStatusBar = statusBar as unknown as StatusBarToggle;

    mockEditor = {
      document: makeDocument('/workspace/project/MyClass.cls'),
      setDecorations: vi.fn()
    } as unknown as vscode.TextEditor;

    Object.defineProperty(vscode.window, 'activeTextEditor', {
      value: mockEditor,
      configurable: true,
      writable: true
    });
    Object.defineProperty(vscode.window, 'visibleTextEditors', {
      value: [mockEditor],
      configurable: true,
      writable: true
    });

    handler = new CodeCoverageHandler(mockStatusBar);
  });

  describe('toggleCoverage', () => {
    it('waits for the preference write before confirming the toggle', async () => {
      (mockStatusBar as { isHighlightingEnabled: boolean }).isHighlightingEnabled = true;
      const writeComplete = await Effect.runPromise(Deferred.make<void>());
      const savePreference = vi.fn(() => Deferred.await(writeComplete));
      const toggle = new CodeCoverageHandler(mockStatusBar, savePreference).toggleCoverage();
      try {
        await vi.waitFor(() => expect(savePreference).toHaveBeenCalledWith(false));
        expect(mockStatusBar.toggle).not.toHaveBeenCalled();
      } finally {
        await Effect.runPromise(Deferred.succeed(writeComplete, undefined));
        await toggle;
      }
      expect(mockStatusBar.toggle).toHaveBeenCalledWith(false);
    });

    it('when highlighting is enabled should turn off and clear decorations', async () => {
      (mockStatusBar as { isHighlightingEnabled: boolean }).isHighlightingEnabled = true;

      await handler.toggleCoverage();

      expect(mockStatusBar.toggle).toHaveBeenCalledWith(false);
      // clear() returns empty ranges → both decoration sets cleared
      const calls = (mockEditor.setDecorations as VitestMock).mock.calls;
      expect(calls[0][1]).toEqual([]);
      expect(calls[1][1]).toEqual([]);
    });

    it('when highlighting is disabled should turn on and apply coverage decorations', async () => {
      (mockStatusBar as { isHighlightingEnabled: boolean }).isHighlightingEnabled = false;
      setWorkspaceFolders();
      (getTestResultsFolder as VitestMock).mockReturnValue(Effect.succeed(orgScopedFolder));
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      vi.spyOn(vscode.workspace.fs, 'readFile').mockResolvedValue(
        encode({ codecoverage: [{ name: 'MyClass', coveredLines: [1], uncoveredLines: [2] }] })
      );

      await handler.toggleCoverage();

      expect(mockStatusBar.toggle).toHaveBeenCalledWith(true);
      // both decoration sets applied with the computed ranges (covered + uncovered)
      const calls = (mockEditor.setDecorations as VitestMock).mock.calls;
      expect(lineNumbers(calls[0][1])).toEqual([0]);
      expect(lineNumbers(calls[1][1])).toEqual([1]);
    });
  });

  it('repaints the already open editor after coverage is saved and stays quiet before results exist', async () => {
    (mockStatusBar as { isHighlightingEnabled: boolean }).isHighlightingEnabled = true;
    (getTestResultsFolder as VitestMock).mockReturnValue(Effect.succeed(orgScopedFolder));
    const readDirectory = vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([]);
    const warn = vi.spyOn(vscode.window, 'showWarningMessage');
    vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
    vi.spyOn(vscode.workspace.fs, 'readFile').mockResolvedValue(
      encode({ codecoverage: [{ name: 'MyClass', coveredLines: [1], uncoveredLines: [2] }] })
    );
    mockWriteResultFiles.mockImplementation(() => {
      readDirectory.mockResolvedValue([['test-result-001.json', vscode.FileType.File]]);
    });
    const runtime = getApexTestingRuntime();
    runtime.runFork(watchCoverageDecorations(mockStatusBar));
    try {
      await vi.waitFor(() => expect(mockEditor.setDecorations).toHaveBeenCalledTimes(2));
      expect(warn).not.toHaveBeenCalled();

      await runtime.runPromise(writeTestResultJsonFile({} as TestResult, orgScopedFolder, true));

      await vi.waitFor(() => expect(mockEditor.setDecorations).toHaveBeenCalledTimes(4));
      const calls = (mockEditor.setDecorations as VitestMock).mock.calls;
      expect(lineNumbers(calls[2][1])).toEqual([0]);
      expect(lineNumbers(calls[3][1])).toEqual([1]);
    } finally {
      await runtime.dispose();
    }
  });
});

describe('CodeCoverageService', () => {
  // One disposable runtime per test: fresh Refs for isolation, disposed in afterEach so no scopes leak.
  let runtime: ReturnType<typeof getApexTestingRuntime>;
  // R channel is broader than CodeCoverageService because getCoverageData also yields
  // ExtensionProviderService and SettingsService — both are provided by TestLayer at runtime.

  const run = <A, E>(effect: Effect.Effect<A, E, any>) => runtime.runPromise(effect);
  const getRanges = () => CodeCoverageService.use(service => service.getRanges());
  const clear = () => CodeCoverageService.use(service => service.clear());
  const applyForEditor = (document: vscode.TextDocument) =>
    CodeCoverageService.use(service => service.applyForEditor(document));
  const handleCoverageException = (
    error: Parameters<(typeof CodeCoverageService)['Service']['handleCoverageException']>[0]
  ) => CodeCoverageService.use(service => service.handleCoverageException(error));

  beforeEach(() => {
    vi.restoreAllMocks();
    mockAppendToChannel.mockClear();
    settingsValues.restorePrevious = true;
    settingsValues.disableWarnings = false;
    setWorkspaceFolders();
    (getTestResultsFolder as VitestMock).mockReturnValue(Effect.succeed(orgScopedFolder));
    runtime = getApexTestingRuntime();
  });

  afterEach(async () => {
    await runtime.dispose();
  });

  describe('Ref state', () => {
    it('getRanges starts empty, reflects applyForEditor, then clear resets it', async () => {
      const classADoc = () => makeDocument('/workspace/project/force-app/main/default/classes/ClassA.cls');
      expect(await run(getRanges())).toEqual({ coveredLines: [], uncoveredLines: [] });

      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      vi.spyOn(vscode.workspace.fs, 'readFile').mockResolvedValue(
        encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1], uncoveredLines: [2] }] })
      );

      await run(applyForEditor(classADoc()));
      const populated = await run(getRanges());
      expect(lineNumbers(populated.coveredLines)).toEqual([0]);
      expect(lineNumbers(populated.uncoveredLines)).toEqual([1]);

      const cleared = await run(clear());
      expect(cleared).toEqual({ coveredLines: [], uncoveredLines: [] });
      expect(await run(getRanges())).toEqual({ coveredLines: [], uncoveredLines: [] });
    });
  });

  describe('aggregation (restore-previous-results enabled by default)', () => {
    const classADoc = () => makeDocument('/workspace/project/force-app/main/default/classes/ClassA.cls');

    it('aggregates coverage from multiple recent files (most recent wins per class)', async () => {
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File],
        ['test-result-002.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      vi.spyOn(vscode.workspace.fs, 'readFile').mockImplementation((uri: URI) => {
        if (uri.path.endsWith('test-result-001.json')) {
          return Promise.resolve(
            encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1], uncoveredLines: [2, 3] }] })
          );
        }
        return Promise.resolve(
          encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1, 2, 3], uncoveredLines: [] }] })
        );
      });

      const ranges = await run(applyForEditor(classADoc()));
      // File 002 wins: 3 covered lines, 0 uncovered
      expect(lineNumbers(ranges.coveredLines)).toEqual([0, 1, 2]);
      expect(lineNumbers(ranges.uncoveredLines)).toEqual([]);
    });

    it('merges coverage from different classes across runs', async () => {
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File],
        ['test-result-002.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      vi.spyOn(vscode.workspace.fs, 'readFile').mockImplementation((uri: URI) => {
        if (uri.path.endsWith('test-result-001.json')) {
          return Promise.resolve(encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1], uncoveredLines: [] }] }));
        }
        return Promise.resolve(
          encode({ codecoverage: [{ name: 'ClassB', coveredLines: [5, 6], uncoveredLines: [7] }] })
        );
      });

      const ranges = await run(
        applyForEditor(makeDocument('/workspace/project/force-app/main/default/classes/ClassB.cls'))
      );
      expect(lineNumbers(ranges.coveredLines)).toEqual([4, 5]);
      expect(lineNumbers(ranges.uncoveredLines)).toEqual([6]);
    });

    it('excludes files older than 24 hours', async () => {
      const oldMtime = now - 25 * 60 * 60 * 1000; // 25 hours ago
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File],
        ['test-result-002.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockImplementation((uri: URI) =>
        Promise.resolve({
          mtime: uri.path.endsWith('test-result-001.json') ? oldMtime : recentMtime
        } as vscode.FileStat)
      );
      vi.spyOn(vscode.workspace.fs, 'readFile').mockImplementation((uri: URI) => {
        if (uri.path.endsWith('test-result-001.json')) {
          return Promise.resolve(
            encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1], uncoveredLines: [2, 3, 4, 5] }] })
          );
        }
        return Promise.resolve(
          encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1, 2, 3, 4, 5], uncoveredLines: [] }] })
        );
      });

      const ranges = await run(applyForEditor(classADoc()));
      // Only file 002 (recent) used — 5 covered, 0 uncovered
      expect(lineNumbers(ranges.coveredLines)).toEqual([0, 1, 2, 3, 4]);
      expect(lineNumbers(ranges.uncoveredLines)).toEqual([]);
    });

    it('excludes -codecoverage.json files from aggregation', async () => {
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File],
        ['test-result-001-codecoverage.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      const readFileSpy = vi.spyOn(vscode.workspace.fs, 'readFile').mockImplementation((uri: URI) => {
        if (uri.path.endsWith('test-result-001.json')) {
          return Promise.resolve(encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1], uncoveredLines: [] }] }));
        }
        return Promise.reject(new Error(`unexpected read: ${uri.path}`));
      });

      await run(applyForEditor(classADoc()));

      const readPaths = readFileSpy.mock.calls.map(([uri]) => (uri as URI).path);
      expect(readPaths.some(p => p.endsWith('-codecoverage.json'))).toBe(false);
    });
  });

  describe('restore-previous-results disabled', () => {
    const classADoc = () => makeDocument('/workspace/project/force-app/main/default/classes/ClassA.cls');

    it('only reads the most recent file', async () => {
      settingsValues.restorePrevious = false;
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File],
        ['test-result-002.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      const readCalls: string[] = [];
      vi.spyOn(vscode.workspace.fs, 'readFile').mockImplementation((uri: URI) => {
        readCalls.push(uri.path);
        if (uri.path.endsWith('test-result-002.json')) {
          return Promise.resolve(
            encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1, 2], uncoveredLines: [3] }] })
          );
        }
        return Promise.reject(new Error(`unexpected read: ${uri.path}`));
      });

      await run(applyForEditor(classADoc()));

      expect(readCalls.some(p => p.endsWith('test-result-001.json'))).toBe(false);
      expect(readCalls.some(p => p.endsWith('test-result-002.json'))).toBe(true);
    });

    it('picks newest file by mtime when filenames are not chronologically sortable', async () => {
      settingsValues.restorePrevious = false;
      const olderMtime = now - 1000 * 60 * 60 * 2; // 2 hours ago
      const newerMtime = now - 1000 * 60; // 1 minute ago
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-707xx0000099999.json', vscode.FileType.File], // alphabetically last, but older
        ['test-result-707xx0000011111.json', vscode.FileType.File] // alphabetically first, but newer
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockImplementation((uri: URI) =>
        Promise.resolve({
          mtime: uri.path.endsWith('test-result-707xx0000099999.json') ? olderMtime : newerMtime
        } as vscode.FileStat)
      );
      const readCalls: string[] = [];
      vi.spyOn(vscode.workspace.fs, 'readFile').mockImplementation((uri: URI) => {
        readCalls.push(uri.path);
        if (uri.path.endsWith('test-result-707xx0000011111.json')) {
          return Promise.resolve(
            encode({ codecoverage: [{ name: 'ClassA', coveredLines: [1, 2, 3], uncoveredLines: [] }] })
          );
        }
        return Promise.reject(new Error(`unexpected read: ${uri.path}`));
      });

      const ranges = await run(applyForEditor(classADoc()));

      expect(readCalls.some(p => p.endsWith('test-result-707xx0000099999.json'))).toBe(false);
      expect(readCalls.some(p => p.endsWith('test-result-707xx0000011111.json'))).toBe(true);
      expect(lineNumbers(ranges.coveredLines)).toEqual([0, 1, 2]);
      expect(lineNumbers(ranges.uncoveredLines)).toEqual([]);
    });
  });

  describe('tagged-error paths', () => {
    const classADoc = () => makeDocument('/workspace/project/force-app/main/default/classes/ClassA.cls');

    it('NoCoverageOnProjectError when results directory is empty', async () => {
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([]);
      const failure = await run(applyForEditor(classADoc()).pipe(Effect.flip));
      expect(failure).toBeInstanceOf(NoCoverageOnProjectError);
    });

    it('NoCoverageOnProjectError when readDirectory fails', async () => {
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockRejectedValue(new Error('boom'));
      const failure = await run(applyForEditor(classADoc()).pipe(Effect.flip));
      expect(failure).toBeInstanceOf(NoCoverageOnProjectError);
    });

    it('StaleResultsError when files exist but none contain coverage keys', async () => {
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      vi.spyOn(vscode.workspace.fs, 'readFile').mockResolvedValue(encode({ tests: [{ outcome: 'Pass' }] }));

      const failure = await run(applyForEditor(classADoc()).pipe(Effect.flip));
      expect(failure).toBeInstanceOf(StaleResultsError);
    });

    it('NoCoverageForFileError when no coverage entry matches the current file', async () => {
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      vi.spyOn(vscode.workspace.fs, 'readFile').mockResolvedValue(
        encode({ codecoverage: [{ name: 'OtherClass', coveredLines: [1], uncoveredLines: [] }] })
      );

      const failure = await run(applyForEditor(classADoc()).pipe(Effect.flip));
      expect(failure).toBeInstanceOf(NoCoverageForFileError);
    });

    it('OutOfSyncCoverageError when a coverage line is outside the document range', async () => {
      const doc = makeDocument('/workspace/project/force-app/main/default/classes/ClassA.cls');
      (doc.lineAt as VitestMock).mockImplementation(() => {
        throw new Error('line out of range');
      });
      vi.spyOn(vscode.workspace.fs, 'readDirectory').mockResolvedValue([
        ['test-result-001.json', vscode.FileType.File]
      ]);
      vi.spyOn(vscode.workspace.fs, 'stat').mockResolvedValue({ mtime: recentMtime } as vscode.FileStat);
      vi.spyOn(vscode.workspace.fs, 'readFile').mockResolvedValue(
        encode({ codecoverage: [{ name: 'ClassA', coveredLines: [999], uncoveredLines: [] }] })
      );

      const failure = await run(applyForEditor(doc).pipe(Effect.flip));
      expect(failure).toBeInstanceOf(OutOfSyncCoverageError);
    });
  });

  describe('handleCoverageException routing', () => {
    it('appends to channel when disable-warnings is enabled', async () => {
      settingsValues.disableWarnings = true;
      await new StaleResultsError({ message: 'no coverage' }).pipe(handleCoverageException, run);
      expect(mockAppendToChannel).toHaveBeenCalledWith('no coverage');
    });

    it('shows a warning message when disable-warnings is disabled', async () => {
      settingsValues.disableWarnings = false;
      const showWarning = vi
        .spyOn(vscode.window, 'showWarningMessage')
        .mockResolvedValue(undefined as unknown as vscode.MessageItem);
      await new StaleResultsError({ message: 'no coverage' }).pipe(handleCoverageException, run);
      expect(showWarning).toHaveBeenCalled();
      expect(mockAppendToChannel).not.toHaveBeenCalled();
    });
  });
});
