/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import { isNotUndefined } from 'effect/Predicate';
import * as Scope from 'effect/Scope';

// eslint-disable-next-line functional/no-let
let extensionScope: Scope.CloseableScope | undefined;

export const getExtensionScope = Effect.fn('getExtensionScope')(function* () {
  extensionScope ??= yield* Scope.make();
  return extensionScope;
});

export const closeExtensionScope = Effect.fn('closeExtensionScope')(function* () {
  if (isNotUndefined(extensionScope)) {
    const closingScope = extensionScope;
    yield* Scope.close(closingScope, Exit.void).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (extensionScope === closingScope) extensionScope = undefined;
        })
      )
    );
  }
});
