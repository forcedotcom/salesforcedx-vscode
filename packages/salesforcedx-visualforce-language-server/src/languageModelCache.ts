/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as Cache from 'effect/Cache';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { type TextDocument } from 'vscode-languageserver-textdocument';
import { type DocumentSnapshot, isCurrentSnapshot } from './documentSnapshot';

export const getLanguageModelCache = <T>(parse: (document: DocumentSnapshot) => Effect.Effect<T>) =>
  Effect.gen(function* () {
    const cache = yield* Cache.make({
      capacity: 10,
      // Expire 60 seconds after parsing, on access. Hits update LRU order but do not extend the TTL.
      timeToLive: Duration.seconds(60),
      lookup: parse
    });
    yield* Effect.addFinalizer(() => Cache.invalidateAll(cache));

    const invalidateKeys = (matches: (key: DocumentSnapshot) => boolean) =>
      Cache.keys(cache).pipe(
        Effect.flatMap(keys =>
          Effect.forEach(Array.from(keys).filter(matches), key => Cache.invalidate(cache, key), { discard: true })
        )
      );

    return {
      get: Effect.fnUntraced(function* (document: DocumentSnapshot) {
        // Queued work can still read its snapshot, but should not cache a closed or superseded revision.
        if (!isCurrentSnapshot(document)) {
          return yield* parse(document);
        }
        const entry = yield* Cache.getOption(cache, document);
        if (Option.isSome(entry)) {
          return entry.value;
        }
        yield* invalidateKeys(key => key.liveDocument === document.liveDocument && key.version < document.version);
        return yield* isCurrentSnapshot(document) ? Cache.get(cache, document) : parse(document);
      }),
      onDocumentRemoved: (liveDocument: TextDocument) => invalidateKeys(key => key.liveDocument === liveDocument)
    };
  });

export type LanguageModelCache<T> = Effect.Success<ReturnType<typeof getLanguageModelCache<T>>>;
