/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { LspFileSystemAccessor, NormalizedPath } from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Arr from 'effect/Array';

export const findFilesInPackageDirectories = async (
  fileSystemAccessor: Pick<LspFileSystemAccessor, 'findFilesWithGlobAsync'>,
  packageDirectoryUris: readonly string[],
  pattern: string
): Promise<NormalizedPath[]> => {
  const results = await Promise.all(
    packageDirectoryUris.map(uri => fileSystemAccessor.findFilesWithGlobAsync(pattern, uri))
  );
  return Arr.dedupe(results.flat());
};
