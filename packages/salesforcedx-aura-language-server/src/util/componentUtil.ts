/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { URI, Utils } from 'vscode-uri';

// Preserve the public path-string API while also accepting remote workspace URIs.
const directoryUri = (file: string): URI => URI.parse(file.replaceAll('\\', '/'));

export const componentFromDirectory = (directory: string, sfdxProject: boolean): string => {
  const uri = directoryUri(directory);
  return `${sfdxProject ? 'c' : Utils.basename(Utils.dirname(uri))}:${Utils.basename(uri)}`;
};

export const componentFromFile = (file: string, sfdxProject: boolean): string | null => {
  const uri = directoryUri(file);
  const directory = Utils.dirname(uri);
  return Utils.basename(uri).replace(/\.[^.]+$/, '') === Utils.basename(directory)
    ? componentFromDirectory(directory.toString(), sfdxProject)
    : null;
};
