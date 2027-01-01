/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { getBaseClientOptions } from '../../../src/languageClient/clientOptions';

vi.mock('vscode');

describe('clientOptions', () => {
  describe('getBaseClientOptions', () => {
    it('should configure file system watcher for directory deletions with correct flags', () => {
      const mockWatcher = {
        onDidCreate: vi.fn(),
        onDidChange: vi.fn(),
        onDidDelete: vi.fn(),
        dispose: vi.fn()
      } as unknown as vscode.FileSystemWatcher;

      const createFileSystemWatcherSpy = vi
        .spyOn(vscode.workspace, 'createFileSystemWatcher')
        .mockReturnValue(mockWatcher);

      const options = getBaseClientOptions({
        workspaceType: 'SFDX',
        sfdxTypingsDir: '/path/to/typings'
      });

      // Verify that fileEvents are configured
      expect(options.synchronize?.fileEvents).toBeDefined();
      expect(Array.isArray(options.synchronize?.fileEvents)).toBe(true);

      // Find the directory watcher call - it should be the last one with pattern '**/'
      const directoryCalls = createFileSystemWatcherSpy.mock.calls.filter(call => call[0] === '**/');
      expect(directoryCalls).toHaveLength(1);

      // Verify the watcher flags for directory deletion monitoring
      // createFileSystemWatcher(pattern, ignoreCreateEvents, ignoreChangeEvents, ignoreDeleteEvents)
      const [pattern, ignoreCreateEvents, ignoreChangeEvents, ignoreDeleteEvents] = directoryCalls[0];
      expect(pattern).toBe('**/');
      expect(ignoreCreateEvents).toBe(true); // Ignore creates - specific watchers handle lwc/ and .js-meta.xml
      expect(ignoreChangeEvents).toBe(true); // Ignore directory changes
      expect(ignoreDeleteEvents).toBe(false); // Watch for directory deletion

      createFileSystemWatcherSpy.mockRestore();
    });

    it('should configure multiple file system watchers including directory watcher', () => {
      const mockWatcher = {
        onDidCreate: vi.fn(),
        onDidChange: vi.fn(),
        onDidDelete: vi.fn(),
        dispose: vi.fn()
      } as unknown as vscode.FileSystemWatcher;

      const createFileSystemWatcherSpy = vi
        .spyOn(vscode.workspace, 'createFileSystemWatcher')
        .mockReturnValue(mockWatcher);

      const options = getBaseClientOptions({
        workspaceType: 'SFDX',
        sfdxTypingsDir: '/path/to/typings'
      });

      // Verify fileEvents array is populated
      const fileEvents = options.synchronize?.fileEvents;
      expect(fileEvents).toBeDefined();
      expect(Array.isArray(fileEvents)).toBe(true);

      // Should have multiple watchers (resources, labels, lwc files, .js-meta.xml, plus directory watcher)
      expect(createFileSystemWatcherSpy.mock.calls.length).toBeGreaterThan(5);

      // Verify specific patterns are watched
      const patterns = createFileSystemWatcherSpy.mock.calls.map(call => call[0]);
      expect(patterns).toContain('**/*.resource');
      expect(patterns).toContain('**/labels/CustomLabels.labels-meta.xml');
      expect(patterns).toContain('**/lwc/*/*.js');
      expect(patterns).toContain('**/'); // Directory watcher

      createFileSystemWatcherSpy.mockRestore();
    });

    it('should scope watchers to package directory URIs with relative patterns', () => {
      const mockWatcher = {
        onDidCreate: vi.fn(),
        onDidChange: vi.fn(),
        onDidDelete: vi.fn(),
        dispose: vi.fn()
      } as unknown as vscode.FileSystemWatcher;
      const packageUris = [
        URI.parse('memfs:/workspace/packages/force-app'),
        URI.file('/workspace/packages/shared sources')
      ];
      const relativePatternMock = vi.fn(function (baseUri: URI, pattern: string) {
        return { baseUri, pattern };
      });
      Object.defineProperty(vscode, 'RelativePattern', {
        configurable: true,
        value: relativePatternMock
      });
      const createFileSystemWatcherSpy = vi
        .spyOn(vscode.workspace, 'createFileSystemWatcher')
        .mockReturnValue(mockWatcher);

      try {
        const options = getBaseClientOptions(
          {
            workspaceType: 'SFDX',
            sfdxTypingsDir: '/path/to/typings'
          },
          packageUris
        );

        expect(options.synchronize?.fileEvents).toHaveLength(18);
        expect(options.initializationOptions).toEqual({
          workspaceType: 'SFDX',
          sfdxTypingsDir: '/path/to/typings',
          packageDirectoryUris: packageUris.map(uri => uri.toString())
        });
        expect(relativePatternMock.mock.calls).toHaveLength(18);
        packageUris.forEach(packageUri => {
          expect(relativePatternMock.mock.calls.filter(([baseUri]) => baseUri === packageUri)).toHaveLength(9);
          expect(relativePatternMock).toHaveBeenCalledWith(packageUri, '**/lwc/*/*.js');
          expect(relativePatternMock).toHaveBeenCalledWith(packageUri, '**/*.js-meta.xml');
          expect(relativePatternMock).toHaveBeenCalledWith(packageUri, '**/');
        });

        const directoryCall = createFileSystemWatcherSpy.mock.calls.find(
          ([pattern]) => typeof pattern !== 'string' && pattern.baseUri === packageUris[0] && pattern.pattern === '**/'
        );
        expect(directoryCall).toEqual([
          expect.objectContaining({ baseUri: packageUris[0], pattern: '**/' }),
          true, // ignoreCreateEvents: true - .js-meta.xml watcher handles needed creates
          true,
          false
        ]);
      } finally {
        createFileSystemWatcherSpy.mockRestore();
        Reflect.deleteProperty(vscode, 'RelativePattern');
      }
    });
  });
});
