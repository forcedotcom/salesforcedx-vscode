/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { AuthInfo, Connection } from '@salesforce/core';
import * as Config from 'effect/Config';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';

await Effect.gen(function* () {
  const { mode, username, orgId, userId, instanceUrl } = yield* Config.all({
    mode: Config.Literals(['save', 'verify'], 'SF_PROJECT_ACTIVATION_AUTH_MODE'),
    username: Config.String('SF_PROJECT_ACTIVATION_USERNAME'),
    orgId: Config.String('SF_PROJECT_ACTIVATION_ORG_ID'),
    userId: Config.String('SF_PROJECT_ACTIVATION_USER_ID'),
    instanceUrl: Config.String('SF_PROJECT_ACTIVATION_INSTANCE_URL')
  });
  if (mode === 'save') {
    const accessToken = Redacted.value(yield* Config.Redacted('SF_ACCESS_TOKEN'));
    yield* Effect.promise(() =>
      AuthInfo.create({
        username,
        accessTokenOptions: { username, orgId, userId, instanceUrl, loginUrl: instanceUrl, accessToken }
      })
    ).pipe(Effect.flatMap(auth => Effect.promise(() => auth.save())));
    return;
  }

  // A separate process must decrypt persisted credentials, then authenticate against the real org.
  const identity = yield* Effect.promise(() => AuthInfo.create({ username })).pipe(
    Effect.flatMap(authInfo => Effect.promise(() => Connection.create({ authInfo }))),
    Effect.flatMap(connection => Effect.promise(() => connection.identity()))
  );
  yield* Schema.decodeUnknownEffect(
    Schema.Struct({ organization_id: Schema.Literal(orgId), username: Schema.Literal(username) })
  )(identity);
}).pipe(Effect.runPromise);
