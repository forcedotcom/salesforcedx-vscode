/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { URI, Utils } from 'vscode-uri';

// A single-letter prefix can be a Windows drive, not a workspace URI scheme.
const toComponentUri = (pathOrUri: string): URI =>
  /^[a-z][a-z\d+.-]+:/i.test(pathOrUri) ? URI.parse(pathOrUri) : URI.file(pathOrUri.replaceAll('\\', '/'));

const componentFromDirectoryUri = (uri: URI, sfdxProject: boolean): string =>
  `${sfdxProject ? 'c' : Utils.basename(Utils.dirname(uri))}:${Utils.basename(uri)}`;

export const componentFromDirectory = (directory: string, sfdxProject: boolean): string =>
  componentFromDirectoryUri(toComponentUri(directory), sfdxProject);

export const componentFromFile = (file: string, sfdxProject: boolean): string | null => {
  const uri = toComponentUri(file);
  const directory = Utils.dirname(uri);
  return Utils.basename(uri).replace(/\.[^.]+$/, '') === Utils.basename(directory)
    ? componentFromDirectoryUri(directory, sfdxProject)
    : null;
};
