/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  ConnectionService,
  InactiveOrgOperationError,
  NoTargetOrgConfiguredError,
  TargetOrgRef,
  authFieldsFromConnection,
  orgIdFromConnection,
  type OrgId
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Scope from 'effect/Scope';
import * as Sink from 'effect/Sink';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';

/** Subscribe before resolving auth; stop the command and join cleanup when its org/user identity changes. */
export const makePreventOrgChanges =
  (message: (orgId: OrgId) => string) =>
  <A, E, R>(command: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Scope.make(),
      scope =>
        Effect.gen(function* () {
          const ref = yield* TargetOrgRef;
          // Subscribe before resolving auth; peel only the initial snapshot, retaining subsequent updates.
          const [, changes] = yield* SubscriptionRef.changes(ref).pipe(Stream.peel(Sink.head()), Scope.provide(scope));
          const connection = yield* ConnectionService.use(service => service.getConnection());
          const expected = yield* Option.match(orgIdFromConnection(connection), {
            onNone: () => Effect.fail(new NoTargetOrgConfiguredError({ message: 'No target org configured' })),
            onSome: Effect.succeed
          });
          const expectedUsername = (
            connection.getUsername() ??
            pipe(
              authFieldsFromConnection(connection),
              Option.flatMap(fields => fields.username),
              Option.getOrUndefined
            )
          )?.toLowerCase();
          const changed = changes.pipe(
            // Connection setup publishes orgId before enriching username. Absence is not a different user.
            // Compare known usernames only; aliases and username casing do not change authenticated identity.
            Stream.filter(
              org =>
                org.orgId !== expected ||
                (isNotUndefined(org.username) &&
                  isNotUndefined(expectedUsername) &&
                  org.username.toLowerCase() !== expectedUsername)
            ),
            Stream.runHead,
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.never,
                onSome: observed =>
                  Effect.fail(
                    new InactiveOrgOperationError({
                      expectedOrgId: expected,
                      message: message(expected),
                      ...(observed.orgId ? { observedOrgId: observed.orgId } : {})
                    })
                  )
              })
            )
          );
          // Only subscription acquisition uses the private scope; work retains the caller's Scope/services.
          return yield* Effect.raceFirst(command, changed);
        }),
      (scope, exit) => Scope.close(scope, exit)
    );
