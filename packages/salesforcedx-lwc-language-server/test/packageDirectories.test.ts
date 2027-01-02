/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  LWC_SERVER_READY_NOTIFICATION,
  type LwcInitializationOptions
} from '@salesforce/salesforcedx-lightning-lsp-common';
import {
  WORKSPACE_DELETE_FILE_REQUEST,
  WORKSPACE_FIND_FILES_REQUEST,
  WORKSPACE_READ_FILE_REQUEST,
  WORKSPACE_STAT_REQUEST,
  type WorkspaceDeleteFileParams,
  type WorkspaceFindFilesParams,
  type WorkspaceReadFileParams,
  type WorkspaceStatParams
} from '@salesforce/salesforcedx-lightning-lsp-common/lspCustomRequests';
import { FILE_STAT } from '@salesforce/salesforcedx-lightning-lsp-common/testUtils';
import { minimatch } from 'minimatch';
import { PassThrough } from 'node:stream';
import {
  ApplyWorkspaceEditRequest,
  ConfigurationRequest,
  createConnection,
  createProtocolConnection,
  InitializedNotification,
  InitializeRequest,
  ShutdownRequest,
  StreamMessageReader,
  StreamMessageWriter,
  TextDocumentEdit
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI, Utils } from 'vscode-uri';
import { LwcServer } from '../src/lwcServer';
import { getTagName } from '../src/tag';

const withServer = async (
  root: URI,
  files: Map<string, string>,
  packageDirectoryUris: readonly URI[] | undefined,
  verify: (server: LwcServer) => Promise<void> | void
) => {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const server = new LwcServer(createConnection(new StreamMessageReader(toServer), new StreamMessageWriter(toClient)));
  const client = createProtocolConnection(new StreamMessageReader(toClient), new StreamMessageWriter(toServer));
  const ready = Promise.withResolvers<void>();
  client.onNotification(LWC_SERVER_READY_NOTIFICATION, () => ready.resolve());
  client.onRequest(ConfigurationRequest.type, () => [true]);
  client.onRequest(WORKSPACE_FIND_FILES_REQUEST, ({ baseFolderUri, pattern }: WorkspaceFindFilesParams) => {
    const prefix = `${baseFolderUri}/`;
    return {
      uris: [...files.keys()].filter(
        file =>
          file.startsWith(prefix) && minimatch(decodeURIComponent(file.slice(prefix.length)), pattern, { dot: true })
      )
    };
  });
  client.onRequest(WORKSPACE_STAT_REQUEST, ({ uri }: WorkspaceStatParams) => ({
    stat: files.has(URI.revive(uri).toString()) ? FILE_STAT : undefined
  }));
  client.onRequest(WORKSPACE_READ_FILE_REQUEST, ({ uri }: WorkspaceReadFileParams) => ({
    content: files.get(URI.revive(uri).toString())
  }));
  client.onRequest(WORKSPACE_DELETE_FILE_REQUEST, ({ uri }: WorkspaceDeleteFileParams) => {
    files.delete(uri);
    return {};
  });
  client.onRequest(ApplyWorkspaceEditRequest.type, ({ edit }) => {
    for (const change of edit.documentChanges ?? []) {
      if (TextDocumentEdit.is(change)) {
        files.set(change.textDocument.uri, change.edits.map(item => item.newText).join(''));
      }
    }
    return { applied: true };
  });
  client.listen();
  server.connection.listen();
  try {
    await client.sendRequest(InitializeRequest.type, {
      processId: null,
      rootUri: null,
      capabilities: { workspace: { configuration: true } },
      workspaceFolders: [{ name: 'project', uri: root.toString() }],
      initializationOptions: {
        workspaceType: 'SFDX',
        packageDirectoryUris: packageDirectoryUris?.map(uri => uri.toJSON())
      } satisfies LwcInitializationOptions
    });
    await client.sendNotification(InitializedNotification.type, {});
    await ready.promise;
    await verify(server);
    await client.sendRequest(ShutdownRequest.type);
  } finally {
    client.dispose();
    server.connection.dispose();
    toServer.destroy();
    toClient.destroy();
  }
};

it.each([URI.file('/project'), URI.parse('memfs:/project')])('uses the supplied package URIs in %s', async root => {
  const uri = (...segments: string[]) => Utils.joinPath(root, ...segments).toString();
  const files = new Map<string, string>();
  const source = "import { LightningElement } from 'lwc'; export default class Component extends LightningElement {}";
  const seedPackage = (directory: string, name: string) => {
    files.set(uri(directory, 'lwc', name, `${name}.js`), source);
    files.set(uri(directory, 'staticresources', `${name}.resource-meta.xml`), '');
    files.set(
      uri(directory, 'labels', 'CustomLabels.labels-meta.xml'),
      `<CustomLabels><labels><fullName>${name}</fullName><value>Test</value></labels></CustomLabels>`
    );
  };
  seedPackage('force-app', 'first');
  seedPackage('shared sources', 'second');
  seedPackage('unregistered', 'stray');
  files.set(uri('shared sources/lwc/tsOnly/tsOnly.ts'), source);

  const typings = '.sfdx/typings/lwc';
  const labelsPath = uri(typings, 'customlabels.d.ts');
  const tsconfigPath = uri('.sfdx/tsconfig.sfdx.json');
  const indexPath = uri('.sfdx/indexes/lwc/custom-components.json');

  await withServer(
    root,
    files,
    [Utils.joinPath(root, 'force-app'), Utils.joinPath(root, 'shared sources')],
    async server => {
      expect(server.componentIndexer.getCustomData().map(getTagName).toSorted()).toEqual(['first', 'second']);
      expect(files.get(tsconfigPath)).toContain('"c/tsOnly"');
      expect(files.get(tsconfigPath)).toContain('/shared sources/lwc/tsOnly/tsOnly');
      expect(files.get(tsconfigPath)).not.toContain('"c/stray"');
      expect(files.has(uri('shared sources/lwc/jsconfig.json'))).toBe(true);
      expect(files.has(uri('shared sources/lwc/tsconfig.json'))).toBe(true);
      expect(files.has(uri('unregistered/lwc/jsconfig.json'))).toBe(false);
      expect(files.get(uri(typings, 'first.resource.d.ts'))).toContain('@salesforce/resourceUrl/first');
      expect(files.get(uri(typings, 'second.resource.d.ts'))).toContain('@salesforce/resourceUrl/second');
      expect(files.has(uri(typings, 'stray.resource.d.ts'))).toBe(false);
      expect(files.get(labelsPath)).toContain('@salesforce/label/c.first');
      expect(files.get(labelsPath)).toContain('@salesforce/label/c.second');
      expect(files.get(labelsPath)).not.toContain('@salesforce/label/c.stray');

      const diagnostics = vi.spyOn(server.connection, 'sendDiagnostics');
      const document = (directory: string, name: string) =>
        TextDocument.create(uri(directory, 'lwc', name, `${name}.html`), 'html', 1, '<template></template>');
      await server.onDidChangeContent({ document: document('shared sources', 'second') });
      await server.onDidChangeContent({ document: document('unregistered', 'stray') });
      expect(diagnostics).toHaveBeenCalledExactlyOnceWith({
        uri: uri('shared sources/lwc/second/second.html'),
        diagnostics: []
      });
    }
  );

  await withServer(root, files, undefined, () => {
    expect(files.get(indexPath)).toContain('second.js');
    expect(files.get(tsconfigPath)).toContain('"c/tsOnly"');
    expect(files.has(labelsPath)).toBe(true);
    expect(files.has(uri(typings, 'second.resource.d.ts'))).toBe(true);
  });

  await withServer(root, files, [], () => {
    expect(files.get(indexPath)).toBe('[]');
    expect(files.get(tsconfigPath)).not.toContain('"c/tsOnly"');
    expect(files.has(labelsPath)).toBe(false);
    expect(files.has(uri(typings, 'second.resource.d.ts'))).toBe(false);
  });
});
