/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { Config } from '@salesforce/core/config';
import { Global } from '@salesforce/core/global';
import {
  AliasService,
  ChannelService,
  FileChangePubSub,
  HostFileWatcher,
  SettingsChangePubSub
} from '@salesforce/vscode-services/v2';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as Stream from 'effect/Stream';
import { URI, Utils } from 'vscode-uri';
import { DefaultOrgConnection } from './connectionService.js';
import { OrgChanges } from './defaultOrgRef.js';

const mergeAliases = (current: readonly string[] | undefined, fresh: string[]) =>
  current?.[0] && fresh.includes(current[0]) ? [current[0], ...fresh.filter(alias => alias !== current[0])] : fresh;

/** Observe aliases, CLI config and web auth settings within the graph's scope. */
export const ConnectionWatcherLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const watcher = yield* HostFileWatcher;
    const alias = yield* AliasService;
    const orgChanges = yield* OrgChanges;
    const connection = yield* DefaultOrgConnection;
    const channel = yield* ChannelService;
    const projectChanges = yield* FileChangePubSub.pipe(Effect.flatMap(PubSub.subscribe));
    const settingsChanges = yield* SettingsChangePubSub.pipe(Effect.flatMap(PubSub.subscribe));
    const configName = Config.getFileName();
    yield* watcher.watch(Utils.joinPath(URI.file(Global.SFDX_DIR), 'alias.json').fsPath).pipe(
      Stream.debounce(Duration.millis(50)),
      Stream.runForEach(() =>
        orgChanges.snapshot.pipe(
          Effect.flatMap(current =>
            current.username
              ? alias
                  .getAliasesFromUsername(current.username)
                  .pipe(
                    Effect.flatMap(fresh =>
                      orgChanges.update(existing =>
                        Effect.succeed({ ...existing, aliases: mergeAliases(existing.aliases, fresh) })
                      )
                    )
                  )
              : Effect.void
          )
        )
      ),
      Effect.forkScoped
    );
    const globalChanges = watcher.watch(Utils.joinPath(URI.file(Global.SF_DIR), configName).fsPath).pipe(
      Stream.catchTag('HostFileWatchError', error =>
        Stream.fromEffect(
          Effect.logWarning('Global config file watch failed; continuing with project config watch', {
            path: error.path,
            reason: error.message
          })
        ).pipe(Stream.drain)
      )
    );
    yield* Stream.merge(
      globalChanges,
      Stream.fromSubscription(projectChanges).pipe(
        Stream.filter(
          event =>
            Utils.basename(event.uri) === configName &&
            Utils.basename(Utils.dirname(event.uri)) === Global.SF_STATE_FOLDER
        )
      )
    ).pipe(
      Stream.debounce(Duration.millis(5)),
      Stream.runForEach(() => connection.refresh),
      Effect.forkScoped
    );
    yield* Stream.fromSubscription(settingsChanges).pipe(
      Stream.filter(event =>
        ['instanceUrl', 'accessToken', 'apiVersion'].some(key =>
          event.affectsConfiguration(`salesforce-web-console.${key}`)
        )
      ),
      Stream.debounce(Duration.millis(100)),
      Stream.tap(() => channel.appendToChannel('ConfigChanged: Web Auth')),
      Stream.runForEach(() => connection.authSettingsChanged),
      Effect.forkScoped
    );
  })
);
