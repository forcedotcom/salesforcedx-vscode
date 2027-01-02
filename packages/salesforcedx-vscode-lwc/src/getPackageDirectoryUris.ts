/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';

export const getPackageDirectoryUris = Effect.fn('lwc:getPackageDirectoryUris')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  return yield* api.v2.services.ProjectService.use(service => service.getSfProject()).pipe(
    Effect.flatMap(project => Effect.try(() => project.getPackageDirectories())),
    Effect.flatMap(directories =>
      Effect.forEach(directories, dir => api.v2.services.FsService.use(service => service.toUri(dir.fullPath)))
    ),
    Effect.orElseSucceed(() => undefined)
  );
});
