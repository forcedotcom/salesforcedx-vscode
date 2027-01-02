/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { FileChangePubSub, type FileChangeEvent } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as PubSub from 'effect/PubSub';
import { workspace } from 'vscode';
import type { BaseLanguageClient } from 'vscode-languageclient';
import { DidChangeWatchedFilesNotification, FileChangeType } from 'vscode-languageserver-protocol';
import { URI, Utils } from 'vscode-uri';
import { registerWatchedFiles } from '../../../src/languageClient/watchedFiles';

vi.mock('vscode');
vi.mock('../../../src/services/runtime', () => ({ getRuntime: () => runtime }));

const events = Effect.runSync(PubSub.unbounded<FileChangeEvent>());
const runtime = ManagedRuntime.make(Layer.succeed(FileChangePubSub, events));
const folder = URI.parse('memfs://workspace/project');
const packageDirectory = Utils.joinPath(folder, 'force-app');
const publish = (...changes: FileChangeEvent[]) => Effect.runSync(PubSub.publishAll(events, changes));

const createFeature = (packageDirectories?: readonly URI[]) => {
  const registerFeature = vi.fn<BaseLanguageClient['registerFeature']>();
  const sendNotification = vi.fn(() => Promise.resolve());
  registerWatchedFiles({ registerFeature, sendNotification, error: vi.fn() }, packageDirectories);
  const [feature] = registerFeature.mock.calls[0];
  return { feature, sendNotification };
};

describe('LWC watched files', () => {
  beforeAll(async () => {
    await runtime.context();
  });
  afterAll(() => runtime.dispose());

  it('forwards package events and parent-only deletions once on each client run', async () => {
    const { feature, sendNotification } = createFeature([packageDirectory]);
    const js = Utils.joinPath(packageDirectory, 'main/default/lwc/example/example.js');
    const bundle = Utils.dirname(js);
    const lwc = Utils.dirname(bundle);
    const resource = Utils.joinPath(packageDirectory, 'staticresources/example page.resource-meta.xml');
    const labels = Utils.joinPath(packageDirectory, 'labels/CustomLabels.labels-meta.xml').with({
      authority: 'WORKSPACE'
    });

    try {
      publish({ type: 'create', uri: js });
      feature.initialize({}, undefined);
      publish(
        { type: 'create', uri: js },
        { type: 'create', uri: bundle },
        { type: 'change', uri: labels },
        { type: 'change', uri: resource },
        { type: 'delete', uri: bundle },
        { type: 'delete', uri: lwc },
        { type: 'change', uri: js.with({ path: js.path.replace('/force-app/', '/force-app-extra/') }) },
        { type: 'delete', uri: lwc.with({ authority: 'other-workspace' }) },
        { type: 'delete', uri: lwc.with({ scheme: 'file', authority: '' }) },
        { type: 'change', uri: Utils.joinPath(bundle, 'example.html') }
      );
      await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
      expect(sendNotification).toHaveBeenLastCalledWith(DidChangeWatchedFilesNotification.type, {
        changes: [
          { uri: js.toString(), type: FileChangeType.Created },
          { uri: labels.toString(), type: FileChangeType.Changed },
          { uri: resource.toString(), type: FileChangeType.Changed },
          { uri: bundle.toString(), type: FileChangeType.Deleted },
          { uri: lwc.toString(), type: FileChangeType.Deleted }
        ]
      });

      feature.clear();
      publish({ type: 'delete', uri: js });
      feature.initialize({}, undefined);
      publish({ type: 'create', uri: js });
      await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(2));
      expect(sendNotification).toHaveBeenLastCalledWith(DidChangeWatchedFilesNotification.type, {
        changes: [{ uri: js.toString(), type: FileChangeType.Created }]
      });
    } finally {
      feature.clear();
    }
  });

  it('keeps package directory casing significant for POSIX file URIs', async () => {
    const directory = URI.file('/project/Foo');
    const { feature, sendNotification } = createFeature([directory]);
    const js = Utils.joinPath(directory, 'lwc/example/example.js');

    try {
      feature.initialize({}, undefined);
      publish(
        { type: 'change', uri: js },
        { type: 'change', uri: js.with({ path: js.path.replace('/Foo/', '/foo/') }) },
        { type: 'delete', uri: URI.file('/project/foo') }
      );
      await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
      expect(sendNotification).toHaveBeenLastCalledWith(DidChangeWatchedFilesNotification.type, {
        changes: [{ uri: js.toString(), type: FileChangeType.Changed }]
      });
    } finally {
      feature.clear();
    }
  });

  it('keeps the workspace-wide file patterns when there are no package directories', async () => {
    const getWorkspaceFolder = vi
      .spyOn(workspace, 'getWorkspaceFolder')
      .mockImplementation(uri =>
        uri.path.startsWith(`${folder.path}/`) ? { uri: folder, index: 0, name: 'project' } : undefined
      );
    const { feature, sendNotification } = createFeature([]);
    const paths = [
      'resource.resource',
      'labels/CustomLabels.labels-meta.xml',
      'staticresources/resource.resource-meta.xml',
      'contentassets/content.asset-meta.xml',
      'lwc/example/example.js',
      'modules/ns/example/example.js',
      'modules/ns/example/example.ts',
      'lwc/example/example.js-meta.xml'
    ];
    const uris = paths.map(path => Utils.joinPath(folder, path));

    try {
      feature.initialize({}, undefined);
      publish(
        ...uris.map(uri => ({ type: 'change' as const, uri })),
        { type: 'create', uri: Utils.joinPath(folder, 'lwc/example/example.ts') },
        { type: 'change', uri: Utils.joinPath(folder, 'elsewhere/resource.resource-meta.xml') },
        { type: 'create', uri: URI.parse('memfs://workspace/outside/lwc/example/example.js') }
      );
      await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
      expect(sendNotification).toHaveBeenLastCalledWith(DidChangeWatchedFilesNotification.type, {
        changes: uris.map(uri => ({ uri: uri.toString(), type: FileChangeType.Changed }))
      });
    } finally {
      feature.clear();
      getWorkspaceFolder.mockRestore();
    }
  });
});
