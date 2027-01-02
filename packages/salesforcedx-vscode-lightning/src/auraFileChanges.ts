/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { FileChangeEvent } from '@salesforce/vscode-services/v2';
import { isNotUndefined } from 'effect/Predicate';
import { type URI, Utils } from 'vscode-uri';

const markupExtensions = 'cmp,app,intf,evt,design,auradoc,tokens';
export const auraDiscoveryGlob = `**/{aura/*,components/*/*}/*.{${markupExtensions},js}`;
const markupPath = new RegExp(`\\.(?:${markupExtensions.replaceAll(',', '|')})$`);
const discoveryPath = /(?:^|\/)(?:aura\/[^/]+|components\/[^/]+\/[^/]+)\/[^/]+$/;

const pathWithin = (folder: URI, uri: URI): string | undefined => {
  if (folder.scheme !== uri.scheme || folder.authority !== uri.authority) return;
  const folderPath = folder.path.replace(/\/$/, '');
  if (folderPath === uri.path.replace(/\/$/, '')) return '';
  return uri.path.startsWith(`${folderPath}/`) ? uri.path.slice(folderPath.length + 1) : undefined;
};
const isWithin = (folder: URI, uri: URI) => isNotUndefined(pathWithin(folder, uri));

const deletesIndexedDirectory = (event: FileChangeEvent, directories: readonly URI[]) =>
  event.type === 'delete' && directories.some(directory => isWithin(event.uri, directory));

export const affectsAuraDiscovery =
  ({
    workspaceFolderUris,
    packageDirectoryUris,
    auraNamespaceRootUris,
    auraBundleUris
  }: {
    workspaceFolderUris: readonly URI[];
    packageDirectoryUris: readonly URI[];
    auraNamespaceRootUris: readonly URI[];
    auraBundleUris: readonly URI[];
  }) =>
  (event: FileChangeEvent): boolean => {
    const { uri, type } = event;
    const name = Utils.basename(uri);
    if (name === 'sfdx-project.json' || name === 'workspace-user.xml') {
      return workspaceFolderUris.some(folder => pathWithin(folder, uri) === name);
    }
    if (name === 'tsconfig.json' || name === 'jsconfig.json') {
      return (
        workspaceFolderUris.some(folder => isWithin(folder, uri)) &&
        auraNamespaceRootUris.some(root => isWithin(Utils.dirname(uri), root))
      );
    }
    return (
      deletesIndexedDirectory(event, auraNamespaceRootUris) ||
      deletesIndexedDirectory(event, auraBundleUris) ||
      (type !== 'change' &&
        (markupPath.test(uri.path) || name.endsWith('.js')) &&
        packageDirectoryUris.some(folder => discoveryPath.test(pathWithin(folder, uri) ?? '')))
    );
  };

export const affectsAuraIndex =
  ({ auraNamespaceRootUris, auraBundleUris }: Parameters<typeof affectsAuraDiscovery>[0]) =>
  (event: FileChangeEvent): boolean =>
    deletesIndexedDirectory(event, auraNamespaceRootUris) ||
    deletesIndexedDirectory(event, auraBundleUris) ||
    (markupPath.test(event.uri.path) && auraNamespaceRootUris.some(root => isWithin(root, event.uri)));
